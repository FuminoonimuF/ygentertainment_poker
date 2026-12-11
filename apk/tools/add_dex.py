#!/usr/bin/env python3
"""把 classes.dex 追加进 aapt2 link 产出的未签名 APK(系统无 zip 命令的替代)。

用法: add_dex.py <base.apk> <classes.dex> <out.apk>
"""
import sys
import zipfile


def main():
    src, dex, out = sys.argv[1:4]
    with zipfile.ZipFile(src) as zin, \
            zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
        for it in zin.infolist():
            zout.writestr(it, zin.read(it.filename))
        zout.write(dex, "classes.dex")
    print("dex injected ->", out)


if __name__ == "__main__":
    main()
