#!/bin/sh
# Renders a fixed set of test scenes to a folder, for comparing two versions of the renderer:
#   tools/scenes.sh out/            (needs tools/serve.py running)
#   tools/bin/image-diff a/1.png b/1.png
for t in webkit-run image-diff sheet; do [ -x tools/bin/$t ] || { mkdir -p tools/bin; swiftc -O tools/$t.swift -o tools/bin/$t; }; done
out=${1:?usage: tools/scenes.sh <folder>}; mkdir -p "$out"; n=0
while read -r q; do
  n=$((n + 1)); tools/bin/webkit-run "http://127.0.0.1:8765/test.html?$q" "$out/$n.png" 600 1280 720 | grep -v "IOS\|DONE" | sed "s/^/$n: /" | cut -c1-160
done <<'LIST'
cam=3,2,150,0,-3&frames=40
cam=3,2,150,0,-3&frames=40&light&scale=0.6&size=1200x675
time=15&weather=thunder&pos=0,150&follow=40,-3,2.6&frames=40&bolt=8
time=21&weather=windy&pos=0,150&follow=10,-6,4&frames=40&light&scale=0.6&size=1200x675
time=5&pos=0,150&follow=150,-5,2.4&frames=40
cam=-30,40,60,-20,-20&frames=40
time=12&weather=rain&cam=8,3,10,180,-2&frames=40&light&scale=0.6&size=1200x675
LIST
