#!/bin/sh
# Builds build/AutumnWanderer.app. Needs only the Xcode Command Line Tools (xcode-select --install)
set -e
cd "$(dirname "$0")"
APP=build/AutumnWanderer.app/Contents
mkdir -p $APP/MacOS $APP/Resources
swiftc -O -target arm64-apple-macosx15.0 -swift-version 5 -wmo -import-objc-header Shaders/ShaderTypes.h Sources/*.swift -o $APP/MacOS/AutumnWanderer \
  -framework Metal -framework MetalKit -framework AppKit -framework AVFoundation
rm -rf $APP/Resources/Shaders && cp -R Shaders $APP/Resources/Shaders
cat > $APP/Info.plist <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>AutumnWanderer</string><key>CFBundleIdentifier</key><string>demo.autumnwanderer</string>
<key>CFBundleName</key><string>Autumn Wanderer</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.0</string>
<key>NSHighResolutionCapable</key><true/><key>LSMinimumSystemVersion</key><string>15.0</string>
</dict></plist>
P
codesign --force -s - build/AutumnWanderer.app 2>/dev/null || true
echo "built build/AutumnWanderer.app"
