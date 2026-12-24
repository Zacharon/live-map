"""Builds the four pictures in vendor/earth from public-domain sources. Needs Pillow and numpy.

Run by hand, only to change the pictures: python scripts/build-earth-pictures.py <folder with the sources>
The folder holds the files listed in vendor/earth/README.md, with the two zips unpacked.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

Image.MAX_IMAGE_PIXELS = None
SOURCE, OUT = Path(sys.argv[1]), Path(__file__).resolve().parent.parent / "vendor" / "earth"
LARGE, SMALL = (4096, 2048), (2048, 1024)


def raster(name, mode):
    return np.asarray(Image.open(next(SOURCE.rglob(name))).convert(mode).resize(LARGE, Image.LANCZOS), float) / 255


def land_mask():
    """Land without lakes, drawn at twice the size so the coast comes out smooth."""
    width, height = LARGE[0] * 2, LARGE[1] * 2
    mask = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(mask)
    for name, inside in (("ne_50m_land.geojson", 255), ("ne_50m_lakes.geojson", 0)):
        for feature in json.loads(next(SOURCE.rglob(name)).read_text(encoding="utf-8"))["features"]:
            shape = feature["geometry"]
            for polygon in [shape["coordinates"]] if shape["type"] == "Polygon" else shape["coordinates"]:
                for index, ring in enumerate(polygon):
                    points = [((lon + 180) / 360 * width, (90 - lat) / 180 * height) for lon, lat, *_ in ring]
                    draw.polygon(points, fill=255 - inside if index else inside)
    return np.asarray(mask.resize(LARGE, Image.LANCZOS), float) / 255


def city_lights():
    """The lights alone. Moonlit ground and snow are taken out, or they would shine like towns."""
    light = np.asarray(Image.open(next(SOURCE.rglob("black-marble-2016.jpg"))).convert("RGB"), float).max(2) / 255
    small = Image.fromarray((light * 255).astype("uint8")).resize((1024, 512), Image.BOX)
    floor = small.filter(ImageFilter.MinFilter(9)).filter(ImageFilter.GaussianBlur(6)).resize(LARGE, Image.BICUBIC)
    usual = small.resize((512, 256), Image.BOX).filter(ImageFilter.MedianFilter(15)).filter(ImageFilter.GaussianBlur(3)).resize(LARGE, Image.BICUBIC)
    ground = np.maximum(np.asarray(floor, float), np.asarray(usual, float)) / 255
    light = np.clip((light - ground - 0.12) / 0.60, 0, 1)
    latitude = 90 - np.arange(LARGE[1]) / LARGE[1] * 180
    light[(latitude < -58) | (latitude > 71.5)] = 0
    north = latitude > 57
    light[north] = np.clip((light[north] - 0.28) / 0.72, 0, 1)
    return light


def save(name, values, quality):
    picture = Image.fromarray((values * 255).round().astype("uint8"))
    for size, amount in ((LARGE, quality[0]), (SMALL, quality[1])):
        picture.resize(size, Image.LANCZOS).save(OUT / f"{name}-{size[0]}.webp", quality=amount, method=6)


# Sea depth goes in the dark half of the scale and land relief in the light half (see unpack in earth-paint.js).
land = land_mask()
depth = np.clip((raster("OB_50M.tif", "RGB") @ np.array([0.3, 0.55, 0.15]) - 0.53) / 0.16, 0, 1)
relief = np.clip((raster("SR_50M.tif", "L") - 0.45) / 0.5, 0, 1)
save("relief", land * (0.55 + 0.45 * relief) + (1 - land) * 0.42 * depth, (50, 62))
save("lights", city_lights(), (45, 50))
