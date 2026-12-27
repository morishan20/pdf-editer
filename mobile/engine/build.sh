#!/bin/bash
# Builds the iPhone app's video and sound engine: FFmpeg compiled to WebAssembly
# WITHOUT its GPL parts, so it is LGPL and fits the App Store's terms.
# It is the same FFmpeg and wrapper as vendor/ffmpeg (@ffmpeg/core 0.12.6), with
# Cisco's OpenH264 (BSD) making H.264 video instead of x264 (GPL).
#
#   mobile/engine/build.sh [work folder]
#
# Needs curl, make, cmake, autoconf, automake, libtool, pkg-config and python3.
# Every source is downloaded at a fixed version. Writes ffmpeg-core.js and ffmpeg-core.wasm.gz here.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mkdir -p "${1:-/tmp/mytools-engine}" && cd "${1:-/tmp/mytools-engine}" && pwd)
export INSTALL_DIR="$WORK/opt" FFMPEG_ST=yes
get() { # name owner/repo ref
  [ -e "$WORK/$1/.ok" ] && return
  rm -rf "${WORK:?}/$1"; mkdir -p "$WORK/$1"
  curl -sSfL "https://codeload.github.com/$2/tar.gz/$3" | tar xz -C "$WORK/$1" --strip-components=1
  touch "$WORK/$1/.ok"
}
get emsdk    emscripten-core/emsdk refs/tags/3.1.40
get wrapper  ffmpegwasm/ffmpeg.wasm refs/tags/v12.15
get ffmpeg   FFmpeg/FFmpeg         refs/tags/n5.1.4
get openh264 cisco/openh264        refs/tags/v2.4.1
get libvpx   webmproject/libvpx    refs/tags/v1.13.1
get lame     ffmpegwasm/lame       2badea1974ae36cb8312afe99cff1e6b3b5decee
get ogg      xiph/ogg              refs/tags/v1.3.5
get vorbis   xiph/vorbis           refs/tags/v1.3.7
get zlib     madler/zlib           refs/tags/v1.3.1

cd "$WORK/emsdk"
[ -e upstream/emscripten/emcc ] || ./emsdk install 3.1.40
./emsdk activate 3.1.40 >/dev/null
# shellcheck disable=SC1091
source ./emsdk_env.sh >/dev/null 2>&1

export CFLAGS="-I$INSTALL_DIR/include -O3 -msimd128"
export CXXFLAGS="$CFLAGS" LDFLAGS="-L$INSTALL_DIR/lib -I$INSTALL_DIR/include -O3 -msimd128"
export EM_PKG_CONFIG_PATH="$INSTALL_DIR/lib/pkgconfig" PKG_CONFIG_PATH="$INSTALL_DIR/lib/pkgconfig"
export EM_TOOLCHAIN_FILE="$EMSDK/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake"
export MAKEFLAGS="-j$(nproc)"
mkdir -p "$INSTALL_DIR/lib/pkgconfig" "$INSTALL_DIR/include"

# libvorbis 1.3.7 needs its own configure step, which the wrapper's script for 1.3.3 left to autogen.sh
sed 's|^emconfigure ./autogen.sh.*|./autogen.sh; emconfigure ./configure "${CONF_FLAGS[@]}"|; s|--enable-shared=no|--enable-shared=no --with-ogg=$INSTALL_DIR|' \
  "$WORK/wrapper/build/vorbis.sh" > "$WORK/vorbis.sh"
lib() { # name
  [ -e "$WORK/$1/.built" ] && return
  echo "== $1"; (cd "$WORK/$1" && bash "$([ -e "$WORK/$1.sh" ] && echo "$WORK/$1.sh" || echo "$WORK/wrapper/build/$1.sh")") > "$WORK/$1.log" 2>&1 || { tail -30 "$WORK/$1.log"; exit 1; }
  touch "$WORK/$1/.built"
}
lib zlib; lib ogg; lib vorbis; lib lame; lib libvpx

if [ ! -e "$WORK/openh264/.built" ]; then
  echo "== openh264"
  cd "$WORK/openh264"
  printf '#define VERSION_NUMBER "openh264 2.4.1"\n' > codec/common/inc/version_gen.h
  mkdir -p obj
  # The encoder only: FFmpeg reads H.264 with its own decoder
  find codec/common/src codec/processing/src codec/encoder -name '*.cpp' -not -iname '*dllentry*' |
    xargs -P "$(nproc)" -I{} sh -c 'em++ $CXXFLAGS -DNDEBUG -fno-exceptions -fno-rtti \
      -Icodec/api/wels -Icodec/api -Icodec/common/inc -Icodec/processing/interface -Icodec/processing/src/common \
      -Icodec/encoder/core/inc -Icodec/encoder/plus/inc -c "$1" -o "obj/$(echo "$1" | tr / _).o"' _ {}
  emar rcs "$INSTALL_DIR/lib/libopenh264.a" obj/*.o
  mkdir -p "$INSTALL_DIR/include/wels" && cp codec/api/wels/*.h "$INSTALL_DIR/include/wels/"
  printf 'Name: OpenH264\nDescription: H.264\nVersion: 2.4.1\nLibs: -L%s -lopenh264\nCflags: -I%s\n' \
    "$INSTALL_DIR/lib" "$INSTALL_DIR/include" > "$INSTALL_DIR/lib/pkgconfig/openh264.pc"
  touch .built
fi

echo "== ffmpeg"
cd "$WORK/ffmpeg"
mkdir -p src && cp -r "$WORK/wrapper/src/bind" "$WORK/wrapper/src/fftools" src/
if [ ! -e .built ]; then
  # No --enable-gpl and no --enable-nonfree: configure refuses GPL parts without it
  bash "$WORK/wrapper/build/ffmpeg.sh" --pkg-config-flags=--static --enable-libopenh264 --disable-decoder=libopenh264 \
    --enable-libvpx --enable-libmp3lame --enable-libvorbis --enable-zlib > "$WORK/ffmpeg.log" 2>&1 ||
    { tail -30 "$WORK/ffmpeg.log"; tail -20 ffbuild/config.log; exit 1; }
  touch .built
fi
grep -q '^License: LGPL' "$WORK/ffmpeg.log" || { echo "This build is not LGPL"; exit 1; }
# postproc is a GPL library; the wrapper's link script names it but nothing uses it
sed '/postproc/d' "$WORK/wrapper/build/ffmpeg-wasm.sh" > "$WORK/link.sh"
bash "$WORK/link.sh" -lopenh264 -lvpx -lmp3lame -lvorbisenc -lvorbisfile -lvorbis -logg -lz -o "$HERE/ffmpeg-core.js"
gzip -9nf "$HERE/ffmpeg-core.wasm" # build-www.js unpacks it
ls -l "$HERE"
