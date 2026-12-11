#!/usr/bin/env python3
"""把 classes.dex 与 native libs 追加进 aapt2 link 产出的未签名 APK。

- classes.dex: deflate;
- lib/<abi>/*.so: STORED 原样存储(zipalign -p 会做 4KB 页对齐,满足
  Android 6+ 直接 mmap 加载 so 的要求)。

用法: pack_extra.py <base.apk> <classes.dex> <out.apk> [jni目录]
jni 目录形如 build/agora-jni/,下设 <abi>/ 子目录。
"""
import os
import sys
import zipfile


def main():
    base, dex, out = sys.argv[1:4]
    jni = sys.argv[4] if len(sys.argv) > 4 else ""
    with zipfile.ZipFile(base) as zin, \
            zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for it in zin.infolist():
            z.writestr(it, zin.read(it.filename))
        z.write(dex, "classes.dex")
        if jni and os.path.isdir(jni):
            for abi in sorted(os.listdir(jni)):
                d = os.path.join(jni, abi)
                if not os.path.isdir(d):
                    continue
                for f in sorted(os.listdir(d)):
                    if f.endswith(".so"):
                        z.write(os.path.join(d, f),
                                "lib/%s/%s" % (abi, f), zipfile.ZIP_STORED)
    print("packed ->", out)


if __name__ == "__main__":
    main()
