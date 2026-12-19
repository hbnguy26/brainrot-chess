"""
Step 4: train the network. Resumable: re-run the same command after a disconnect
(Kaggle/Colab sessions end) and it continues from <out>/last.pt.

  python train.py --data ../data/bootstrap --out ../runs/v1 --epochs 4
  python train.py --data ../data/bootstrap ../data/sp-1 --init ../runs/v1/best.pt --out ../runs/v2
"""
from __future__ import annotations

import argparse
import csv
import math
import os
import time

import numpy as np
import torch
import torch.nn.functional as F

from data import load_records, to_tensors
from model import Net


def pick_device(name: str = "auto") -> torch.device:
    """auto = CUDA if present, else CPU. Apple's MPS only when asked: on the owner's Intel Mac
    (AMD Radeon Pro 5300M, torch 2.2.2) training on MPS made the network worse at every step
    while the same run on CPU improved it."""
    if name != "auto":
        return torch.device(name)
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


# how v2 records become targets (set from --temperature / --value-mix)
TARGETS = {"temperature": 0.3, "value_mix": 0.0}


def losses(net, batch, device):
    planes, policy, value = (torch.from_numpy(a).to(device) for a in to_tensors(batch, **TARGETS))
    logits, v = net(planes)
    policy_loss = -(policy * F.log_softmax(logits, dim=1)).sum(dim=1).mean()
    value_loss = F.mse_loss(v, value)
    top1 = (logits.argmax(1) == policy.argmax(1)).float().mean()
    return policy_loss, value_loss, top1


@torch.no_grad()
def validate(net, records, device, batch_size):
    net.eval()
    sums = np.zeros(3)
    n = 0
    for i in range(0, len(records), batch_size):
        b = records[i:i + batch_size]
        sums += [x.item() * len(b) for x in losses(net, b, device)]
        n += len(b)
    net.train()
    return sums / max(n, 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", nargs="+", required=True, help="data directories (newest last)")
    ap.add_argument("--out", required=True)
    ap.add_argument("--init", help="start from this checkpoint's weights (next self-play generation)")
    ap.add_argument("--epochs", type=float, default=4)
    ap.add_argument("--batch", type=int, default=512)
    ap.add_argument("--lr", type=float, default=2e-3)
    ap.add_argument("--wd", type=float, default=1e-4)
    ap.add_argument("--channels", type=int, default=64)
    ap.add_argument("--blocks", type=int, default=6)
    ap.add_argument("--value-weight", type=float, default=1.0)
    ap.add_argument("--max-records", type=int, help="replay window: only the newest N records")
    ap.add_argument("--temperature", type=float, default=0.3,
                    help="v2 data: policy weight exp(-points lost / temperature) over the teacher's scored moves")
    ap.add_argument("--value-mix", type=float, default=0.0,
                    help="v2 data: value target = mix x teacher score + (1 - mix) x game result")
    ap.add_argument("--val-frac", type=float, default=0.02)
    ap.add_argument("--device", default="auto", help="auto (CUDA, else CPU), cpu, cuda or mps")
    ap.add_argument("--checkpoint-minutes", type=float, default=10)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    device = pick_device(args.device)
    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)

    TARGETS.update(temperature=args.temperature, value_mix=args.value_mix)
    records = load_records(args.data, args.max_records)
    order = rng.permutation(len(records))
    n_val = max(1, int(len(records) * args.val_frac))
    val, train = records[order[:n_val]], records[order[n_val:]]
    steps_per_epoch = math.ceil(len(train) / args.batch)
    total_steps = int(steps_per_epoch * args.epochs)
    print(f"{len(train):,} train / {len(val):,} val records on {device}; {total_steps:,} steps")

    net = Net(args.channels, args.blocks).to(device)
    opt = torch.optim.AdamW(net.parameters(), lr=args.lr, weight_decay=args.wd)
    warmup = min(500, total_steps // 10 + 1)
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt, lambda s: min(1.0, (s + 1) / warmup) * 0.5 * (1 + math.cos(math.pi * min(1.0, s / max(1, total_steps)))))
    step, best = 0, float("inf")

    last = os.path.join(args.out, "last.pt")
    if os.path.exists(last):
        ck = torch.load(last, map_location=device, weights_only=False)
        net.load_state_dict(ck["model"]); opt.load_state_dict(ck["opt"]); sched.load_state_dict(ck["sched"])
        step, best = ck["step"], ck["best"]
        print(f"resumed from {last} at step {step:,}")
    elif args.init:
        net.load_state_dict(torch.load(args.init, map_location=device, weights_only=False)["model"])
        print(f"initialised from {args.init}")

    def save(path, extra=None):
        torch.save({"model": net.state_dict(), "opt": opt.state_dict(), "sched": sched.state_dict(),
                    "step": step, "best": best, "config": net.config, "args": vars(args), **(extra or {})}, path + ".tmp")
        os.replace(path + ".tmp", path)  # never leave a half-written checkpoint

    metrics = open(os.path.join(args.out, "metrics.csv"), "a", newline="")
    writer = csv.writer(metrics)
    if metrics.tell() == 0:
        writer.writerow(["step", "epoch", "lr", "train_policy", "train_value", "val_policy", "val_value", "val_top1"])

    net.train()
    last_save = time.time()
    running = np.zeros(2)
    log_every = max(1, min(200, steps_per_epoch // 5))
    while step < total_steps:
        epoch = step // steps_per_epoch
        perm = np.random.default_rng(args.seed + epoch).permutation(len(train))
        for i in range((step % steps_per_epoch) * args.batch, len(train), args.batch):
            if step >= total_steps:
                break
            pl, vl, _ = losses(net, train[perm[i:i + args.batch]], device)
            loss = pl + args.value_weight * vl
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(), 5.0)
            opt.step(); sched.step(); step += 1
            running = 0.98 * running + 0.02 * np.array([pl.item(), vl.item()]) if running.any() else np.array([pl.item(), vl.item()])

            end_of_epoch = step % steps_per_epoch == 0 or step == total_steps
            if step % log_every == 0 or end_of_epoch:
                row = [step, round(step / steps_per_epoch, 3), f"{sched.get_last_lr()[0]:.2e}", *np.round(running, 4)]
                if end_of_epoch:
                    vp, vv, top1 = (float(x) for x in validate(net, val, device, args.batch * 2))
                    row += [round(vp, 4), round(vv, 4), round(top1, 4)]
                    if vp + args.value_weight * vv < best:
                        best = float(vp + args.value_weight * vv)
                        save(os.path.join(args.out, "best.pt"), {"val": {"policy": vp, "value": vv, "top1": top1}})
                writer.writerow(row); metrics.flush()
                print("step {:>7} epoch {:>6} lr {} | train policy {:.3f} value {:.3f}".format(*row[:5]) +
                      (" | val policy {:.3f} value {:.3f} top1 {:.1%}".format(*row[5:]) if end_of_epoch else ""), flush=True)
            if time.time() - last_save > args.checkpoint_minutes * 60 or end_of_epoch:
                save(last); last_save = time.time()
    print(f"done. best val loss {best:.4f} -> {os.path.join(args.out, 'best.pt')}")


if __name__ == "__main__":
    main()
