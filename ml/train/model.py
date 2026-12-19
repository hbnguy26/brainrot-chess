"""Level 3 network: a small ResNet that sees the board AND the ruleset (19 planes)."""
import torch
from torch import nn

from data import PLANES


class Block(nn.Module):
    def __init__(self, c: int):
        super().__init__()
        self.conv1 = nn.Conv2d(c, c, 3, padding=1, bias=False)
        self.bn1 = nn.BatchNorm2d(c)
        self.conv2 = nn.Conv2d(c, c, 3, padding=1, bias=False)
        self.bn2 = nn.BatchNorm2d(c)

    def forward(self, x):
        y = torch.relu(self.bn1(self.conv1(x)))
        y = self.bn2(self.conv2(y))
        return torch.relu(x + y)


class Net(nn.Module):
    """
    Input  [B, 19, 8, 8]
    policy [B, 4096] logits, index = from * 64 + to (canonical squares)
    value  [B] in [-1, 1]: expected result for the side to move
    """

    def __init__(self, channels: int = 64, blocks: int = 6):
        super().__init__()
        self.config = {"channels": channels, "blocks": blocks}
        self.stem = nn.Sequential(nn.Conv2d(PLANES, channels, 3, padding=1, bias=False), nn.BatchNorm2d(channels), nn.ReLU())
        self.tower = nn.Sequential(*[Block(channels) for _ in range(blocks)])
        # policy: one output channel per destination square, evaluated at every origin square
        self.policy = nn.Conv2d(channels, 64, 1)
        self.value = nn.Sequential(
            nn.Conv2d(channels, 1, 1, bias=False), nn.BatchNorm2d(1), nn.ReLU(), nn.Flatten(),
            nn.Linear(64, 64), nn.ReLU(), nn.Linear(64, 1), nn.Tanh(),
        )

    def forward(self, x):
        h = self.tower(self.stem(x))
        p = self.policy(h)  # [B, to, rank, file]
        p = p.permute(0, 2, 3, 1).reshape(x.shape[0], 64 * 64)  # [B, from*64 + to]
        return p, self.value(h).squeeze(1)
