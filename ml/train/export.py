"""
Export a checkpoint to ONNX for onnxruntime (browser + Node).

  python export.py ../runs/v1/best.pt ../runs/v1/model.onnx
"""
import json
import sys

import numpy as np
import onnx
import torch

from model import Net


def main(ckpt_path: str, out_path: str):
    ck = torch.load(ckpt_path, map_location="cpu", weights_only=False)
    net = Net(**ck["config"])
    net.load_state_dict(ck["model"])
    net.eval()
    dummy = torch.zeros(1, 19, 8, 8)
    kwargs = dict(input_names=["planes"], output_names=["policy", "value"], opset_version=17,
                  dynamic_axes={"planes": {0: "batch"}, "policy": {0: "batch"}, "value": {0: "batch"}})
    try:  # torch >= 2.5 defaults to a new exporter that needs extra packages; use the classic one
        torch.onnx.export(net, dummy, out_path, dynamo=False, **kwargs)
    except TypeError:  # older torch (e.g. 2.2 on Intel Macs) has no `dynamo` argument
        torch.onnx.export(net, dummy, out_path, **kwargs)
    onnx.checker.check_model(onnx.load(out_path))
    meta = {"format": "brainrot-v1", "config": ck["config"], "step": ck["step"], "val": ck.get("val"),
            "params": int(sum(p.numel() for p in net.parameters()))}
    json.dump(meta, open(out_path.replace(".onnx", ".json"), "w"), indent=2)
    # Parity vector: ml/src/check-model.ts runs the ONNX file on the same input in
    # onnxruntime-web and must get the same numbers PyTorch does.
    probe = torch.from_numpy((np.random.default_rng(0).random((2, 19, 8, 8)) < 0.1).astype(np.float32))
    with torch.no_grad():
        pp, pv = net(probe)
        p, v = net(dummy)
    json.dump({"input": probe.flatten().tolist(), "policy": pp[:, :16].flatten().tolist(), "policyArgmax": pp.argmax(1).tolist(),
               "value": pv.tolist()}, open(out_path.replace(".onnx", ".check.json"), "w"))
    print(f"exported {out_path}: {meta['params']:,} params; start-position check: value {v.item():+.3f}, "
          f"policy sum {torch.softmax(p, 1).sum().item():.3f}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
