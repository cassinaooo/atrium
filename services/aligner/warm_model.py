#!/usr/bin/env python
"""Download + cache the model weights at image-build time (baked into the layer).

Run during `docker build` so the ~360 MB weights ship in the image and a cold
Cloud Run instance never downloads them on the first request.
"""

from aligner.model import warm

if __name__ == "__main__":
    warm()
    print("model warmed (weights cached on disk)")
