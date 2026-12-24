#!/usr/bin/env bash
# Build small, self-contained mpv and ffmpeg programs for the DJ Mac runtime.
#
# Bridge plays local tracks, speech, and segment themes with mpv, and encodes track previews with ffmpeg.
# These builds have no video output and link only to macOS itself, so they run on a Mac without Homebrew.
#
# Usage: scripts/build-media-tools.sh <output-dir> [arm64|x64]
#
# The result is cached in dist/.cache by a hash of this script, so only the first build is slow.
# Build tools (meson, ninja, jinja2, pkgconf) go into a private Python environment there.
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:?usage: build-media-tools.sh <output-dir> [arm64|x64]}"
ARCH="${2:-$(uname -m)}"
MIN_MACOS=14.0

case "$ARCH" in
  arm64) CPU=arm64; FAMILY=aarch64; HOST=aarch64-apple-darwin ;;
  x64 | x86_64) CPU=x86_64; FAMILY=x86_64; HOST=x86_64-apple-darwin ;;
  *) echo "error: unknown architecture ${ARCH}" >&2; exit 1 ;;
esac

# name, SHA-256 (as published by Homebrew for the same release), source
SOURCES=(
  "ffmpeg 1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433 https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz"
  "mpv bcfebbfa2b65a6d88dc97ea18117831072373e38b5785a2afb874ed4df5070dd https://github.com/mpv-player/mpv/archive/refs/tags/v0.42.0.tar.gz"
  "libplacebo 14ceeeb14d1c08fcdb1a782a06129da11f842c6fddbf3a43c1c4061406ad03d2 https://code.videolan.org/videolan/libplacebo/-/archive/v7.387.0/libplacebo-v7.387.0.tar.bz2"
  "libass 2dca25c0e0c837ddf00b52011b3f82cac1e4ddd3ad018227806b0c2288864acc https://github.com/libass/libass/releases/download/0.17.5/libass-0.17.5.tar.xz"
  "harfbuzz e2ec49090744383cdbe7df808c1cedaafba06a97be8dc4211fe546ba585f12cb https://github.com/harfbuzz/harfbuzz/releases/download/15.2.0/harfbuzz-15.2.0.tar.xz"
  "freetype 93cd47eb719c325107f2d3cf087d06299e944c3b48a40b55537302304dea1dd5 https://downloads.sourceforge.net/project/freetype/freetype2/2.15.0/freetype-2.15.0.tar.xz"
  "fribidi 1de5e8073d035388b71d0b2d452b1da1f8caeea8a7702997b401fe1b6250727f https://github.com/fribidi/fribidi/releases/download/v1.0.18/fribidi-1.0.18.tar.xz"
  "lame 9e429838b6f7d222c1c8b13aba22adf51a3dbb5e85ef835a1a9dc3d17967bb11 https://downloads.sourceforge.net/project/lame/lame/4.1/lame-4.1.tar.gz"
)

CACHE="${ROOT}/dist/.cache/media-tools"
RESULT="${CACHE}/${CPU}-$(shasum -a 256 "$0" | cut -c1-12)"

install_result() {
  mkdir -p "$OUT/licenses"
  install -m 755 "${RESULT}/mpv" "${RESULT}/ffmpeg" "$OUT/"
  cp "${RESULT}/licenses/"* "$OUT/licenses/"
}

if [[ -x "${RESULT}/mpv" && -x "${RESULT}/ffmpeg" ]]; then
  install_result
  exit 0
fi

WORK="${CACHE}/work-${CPU}"
PREFIX="${WORK}/prefix"
LOG="${WORK}/build.log"
rm -rf "$WORK"
mkdir -p "${CACHE}/src" "$PREFIX"
trap 'echo "error: media tools build failed. The log is ${LOG}" >&2; tail -25 "$LOG" >&2' ERR

fetch() { # <name> <sha256> <url>
  local file="${CACHE}/src/$1-${3##*/}"
  if [[ ! -f "$file" ]]; then
    echo "==> Downloading $3"
    curl -fsSL -o "${file}.part" "$3"
    mv "${file}.part" "$file"
  fi
  if [[ "$(shasum -a 256 "$file" | cut -d' ' -f1)" != "$2" ]]; then
    echo "error: checksum mismatch for $3" >&2
    rm -f "$file"
    return 1
  fi
  mkdir -p "${WORK}/$1"
  tar -xf "$file" -C "${WORK}/$1" --strip-components 1
}
for source in "${SOURCES[@]}"; do
  read -r name sum url <<<"$source"
  fetch "$name" "$sum" "$url"
done

VENV="${CACHE}/venv"
if [[ ! -x "${VENV}/bin/meson" ]]; then
  python3 -m venv "$VENV"
  "${VENV}/bin/pip" install --quiet --disable-pip-version-check \
    'meson>=1.8,<2' 'ninja>=1.12,<2' 'jinja2>=3.1,<4' 'pkgconf>=2.3,<3'
fi
# Only the private tools and macOS, so nothing from Homebrew can be picked up by accident.
export PATH="${VENV}/bin:/usr/bin:/bin:/usr/sbin:/sbin"
unset CPATH LIBRARY_PATH CFLAGS CXXFLAGS LDFLAGS PKG_CONFIG_PATH
SDKROOT="$(xcrun --sdk macosx --show-sdk-path)"
export SDKROOT MACOSX_DEPLOYMENT_TARGET="$MIN_MACOS"
export PKG_CONFIG_LIBDIR="${PREFIX}/lib/pkgconfig"
# The real program: the wrapper script beside it prints nothing in this setup.
PKGCONF="$(find "${VENV}/lib" -path "*/pkgconf/.bin/pkgconf" -type f | head -1)"
JOBS="$(sysctl -n hw.ncpu)"
FLAGS="-arch ${CPU} -mmacosx-version-min=${MIN_MACOS}"

cat > "${WORK}/cross.ini" <<INI
[binaries]
c = ['clang', '-arch', '${CPU}']
cpp = ['clang++', '-arch', '${CPU}']
objc = ['clang', '-arch', '${CPU}']
ar = 'ar'
strip = 'strip'
pkg-config = '${PKGCONF}'
[built-in options]
c_args = ['-mmacosx-version-min=${MIN_MACOS}', '-I${PREFIX}/include']
cpp_args = ['-mmacosx-version-min=${MIN_MACOS}', '-I${PREFIX}/include']
objc_args = ['-mmacosx-version-min=${MIN_MACOS}', '-I${PREFIX}/include']
c_link_args = ['-mmacosx-version-min=${MIN_MACOS}', '-L${PREFIX}/lib', '-lc++']
cpp_link_args = ['-mmacosx-version-min=${MIN_MACOS}', '-L${PREFIX}/lib']
objc_link_args = ['-mmacosx-version-min=${MIN_MACOS}', '-L${PREFIX}/lib']
[host_machine]
system = 'darwin'
subsystem = 'macos'
kernel = 'xnu'
cpu_family = '${FAMILY}'
cpu = '${FAMILY}'
endian = 'little'
INI

meson_build() { # <name> [options...]
  local name="$1"
  shift
  echo "==> Building ${name} (${CPU})"
  {
    meson setup "${WORK}/${name}/build" "${WORK}/${name}" --cross-file "${WORK}/cross.ini" \
      --prefix "$PREFIX" --libdir lib --buildtype release --default-library static --prefer-static \
      --auto-features disabled --wrap-mode nodownload "$@"
    meson compile -C "${WORK}/${name}/build"
    meson install -C "${WORK}/${name}/build"
  } >>"$LOG" 2>&1
}

echo "==> Building lame (${CPU})"
(
  cd "${WORK}/lame"
  ./configure --host="$HOST" --prefix="$PREFIX" --disable-shared --enable-static --disable-frontend \
    --disable-decoder --disable-gtktest CC="clang ${FLAGS}"
  make -j"$JOBS"
  make install
) >>"$LOG" 2>&1

echo "==> Building ffmpeg (${CPU})"
(
  cd "${WORK}/ffmpeg"
  ./configure --prefix="$PREFIX" --arch="$FAMILY" --target-os=darwin --enable-cross-compile \
    --cc="clang ${FLAGS}" --pkg-config="$PKGCONF" --pkg-config-flags=--static \
    --extra-cflags="-I${PREFIX}/include" --extra-ldflags="-L${PREFIX}/lib" \
    --enable-static --disable-shared --disable-autodetect --disable-doc --disable-debug \
    --disable-x86asm --disable-avdevice --disable-programs --enable-ffmpeg \
    --disable-encoders --disable-muxers --disable-hwaccels \
    --enable-libmp3lame --enable-encoder=libmp3lame --enable-muxer=mp3 \
    --enable-securetransport --enable-zlib
  make -j"$JOBS"
  make install
) >>"$LOG" 2>&1

# mpv cannot be built without its subtitle and rendering libraries, even though this build shows neither.
meson_build freetype
meson_build fribidi -Dtests=false -Ddocs=false -Dbin=false
meson_build harfbuzz -Dtests=disabled -Ddocs=disabled -Dutilities=disabled
meson_build libass -Dcoretext=enabled -Drequire-system-font-provider=true
# libplacebo parses numbers in shader files with fast_float, which its release archive leaves out. Shaders are
# never loaded here, so the C library's parser stands in for it.
mkdir -p "${PREFIX}/include/fast_float"
cat > "${PREFIX}/include/fast_float/fast_float.h" <<'HEADER'
#pragma once
#include <charconv>
#include <cstdlib>
#include <string>
#include <system_error>
#include <xlocale.h>
namespace fast_float {
template <typename T>
std::from_chars_result from_chars(const char *first, const char *last, T &value) {
    const std::string text(first, last);
    char *end = nullptr;
    const double parsed = strtod_l(text.c_str(), &end, LC_C_LOCALE);
    if (end == text.c_str()) return {first, std::errc::invalid_argument};
    value = static_cast<T>(parsed);
    return {first + (end - text.c_str()), std::errc()};
}
}
HEADER
# Its "Vulkan is not supported" functions need Vulkan's headers. Nothing in this build calls them.
echo '/* Emptied by build-media-tools.sh. */' > "${WORK}/libplacebo/src/vulkan/stubs.c"
meson_build libplacebo -Ddemos=false -Dtests=false
# Without its Mac window code, mpv leaves out a helper file that its CoreAudio output needs.
sed -i '' "s|'audio/out/ao_coreaudio_utils.c')|'audio/out/ao_coreaudio_utils.c', 'osdep/utils-mac.c')|" "${WORK}/mpv/meson.build"
grep -q "ao_coreaudio_utils.c', 'osdep/utils-mac.c'" "${WORK}/mpv/meson.build"
# b_lundef makes a missing function fail the build. mpv's default lets it crash when the function is first used.
# cplugins is only here because mpv rejects the --script-opts option that Bridge passes when no scripting is built in.
meson_build mpv -Dcplugins=enabled -Db_lundef=true -Dgpl=false -Dcplayer=true -Dlibmpv=false -Dcoreaudio=enabled -Dgl=disabled -Dbuild-date=false

mkdir -p "${RESULT}.new/licenses"
for tool in mpv ffmpeg; do
  strip -x -o "${RESULT}.new/${tool}" "${PREFIX}/bin/${tool}"
  chmod 755 "${RESULT}.new/${tool}"
  if otool -L "${RESULT}.new/${tool}" | tail -n +2 | grep -vE '^[[:space:]]+(/usr/lib/|/System/Library/)'; then
    echo "error: ${tool} links to a library outside macOS" >&2
    exit 1
  fi
done

{
  echo "This app includes mpv and ffmpeg, run as separate programs. They are built under the GNU Lesser"
  echo "General Public License by scripts/build-media-tools.sh in the Listening Room source, which also makes"
  echo "small changes to libplacebo and mpv. The sources are:"
  echo
  for source in "${SOURCES[@]}"; do
    read -r name _ url <<<"$source"
    echo "  ${name}: ${url}"
  done
  echo
  echo "The license of each part is beside this file."
} > "${RESULT}.new/licenses/MPV-FFMPEG.txt"
for source in "${SOURCES[@]}"; do
  read -r name _ _ <<<"$source"
  for file in LICENSE.LGPL COPYING.LGPLv2.1 docs/FTL.TXT COPYING LICENSE; do
    if [[ -f "${WORK}/${name}/${file}" ]]; then
      cp "${WORK}/${name}/${file}" "${RESULT}.new/licenses/${name}-LICENSE.txt"
      break
    fi
  done
done

rm -rf "$RESULT"
mv "${RESULT}.new" "$RESULT"
rm -rf "$WORK"
install_result
