#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
project_dir="$(cd "${script_dir}/.." && pwd)"
fixture_dir="${project_dir}/tests/fixtures/media"
tmp_dir="$(mktemp -d)"
trap 'rm -rf "${tmp_dir}"' EXIT

mkdir -p "${fixture_dir}/high" "${fixture_dir}/low" "${fixture_dir}/audio"
mkdir -p "${tmp_dir}/high" "${tmp_dir}/low" "${tmp_dir}/audio"

(cd "${tmp_dir}/high" && ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "testsrc2=size=160x90:rate=12" -t 1 \
  -an -c:v libx264 -preset veryslow -crf 18 -pix_fmt yuv420p -g 12 -keyint_min 12 -sc_threshold 0 \
  -f hls -hls_time 10 -hls_list_size 0 -hls_playlist_type vod -hls_segment_type fmp4 \
  -hls_fmp4_init_filename init.mp4 -hls_segment_filename "segment-%d.m4s" \
  "media.m3u8")

(cd "${tmp_dir}/low" && ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "testsrc2=size=96x54:rate=12" -t 1 \
  -an -c:v libx264 -preset veryslow -crf 32 -pix_fmt yuv420p -g 12 -keyint_min 12 -sc_threshold 0 \
  -f hls -hls_time 10 -hls_list_size 0 -hls_playlist_type vod -hls_segment_type fmp4 \
  -hls_fmp4_init_filename init.mp4 -hls_segment_filename "segment-%d.m4s" \
  "media.m3u8")

(cd "${tmp_dir}/audio" && ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "sine=frequency=880:sample_rate=48000" -t 1 \
  -vn -c:a aac -b:a 48k \
  -f hls -hls_time 10 -hls_list_size 0 -hls_playlist_type vod -hls_segment_type fmp4 \
  -hls_fmp4_init_filename init.mp4 -hls_segment_filename "segment-%d.m4s" \
  "media.m3u8")

for stream in high low audio; do
  install -m 0644 "${tmp_dir}/${stream}/init.mp4" "${fixture_dir}/${stream}/init.mp4"
  install -m 0644 "${tmp_dir}/${stream}/segment-0.m4s" "${fixture_dir}/${stream}/segment-0.m4s"
  install -m 0644 "${tmp_dir}/${stream}/media.m3u8" "${fixture_dir}/${stream}/media.m3u8"
done

sha256sum \
  "${fixture_dir}/high/init.mp4" "${fixture_dir}/high/segment-0.m4s" \
  "${fixture_dir}/low/init.mp4" "${fixture_dir}/low/segment-0.m4s" \
  "${fixture_dir}/audio/init.mp4" "${fixture_dir}/audio/segment-0.m4s"
