#!/bin/zsh
# Builds NeuroOS.app and the native helper. Needs Apple's free Command Line Tools: xcode-select --install
set -e
cd "${0:A:h}/.."; ROOT=$PWD; TMP=$(mktemp -d); APP="$TMP/NeuroOS.app"      # built outside the folder: file labels from Desktop/iCloud break signing
mkdir -p mac/bin
echo "Building the helper (OCR, PDF text, search by meaning)…"
swiftc -O mac/native.swift -o mac/bin/neuron-native
echo "Building NeuroOS.app…"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -swift-version 5 mac/NeuroOS.swift -o "$APP/Contents/MacOS/NeuroOS"
cp mac/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
P="$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add CFBundleName string NeuroOS" -c "Add CFBundleIdentifier string local.neuroos.app" -c "Add CFBundleExecutable string NeuroOS" -c "Add CFBundleIconFile string AppIcon" -c "Add CFBundlePackageType string APPL" -c "Add CFBundleShortVersionString string 2.8" -c "Add CFBundleVersion string 28" -c "Add LSMinimumSystemVersion string 14.0" -c "Add NSHighResolutionCapable bool true" \
  -c "Add NSMicrophoneUsageDescription string NeuroOS listens only while the microphone button is on, to turn your speech into text." -c "Add NSSpeechRecognitionUsageDescription string NeuroOS turns your speech into text." -c "Add NSAppleEventsUsageDescription string NeuroOS controls Spotify when you press its buttons." \
  -c "Add NSAppTransportSecurity dict" -c "Add NSAppTransportSecurity:NSAllowsLocalNetworking bool true" "$P" >/dev/null
plutil -insert NeuronRoot -string "$ROOT" "$P"
xattr -cr "$APP"; codesign --force --sign - "$APP" 2>/dev/null
rm -rf "$ROOT/NeuroOS.app"; ditto --norsrc --noextattr "$APP" "$ROOT/NeuroOS.app"
# a copy in Applications, so Spotlight and Launchpad find it
DEST=/Applications; [ -w "$DEST" ] || { DEST="$HOME/Applications"; mkdir -p "$DEST"; }
if [ "${1:-}" != "--no-install" ]; then rm -rf "$DEST/NeuroOS.app"; ditto --norsrc --noextattr "$APP" "$DEST/NeuroOS.app"; echo "Installed: $DEST/NeuroOS.app"; fi
rm -rf "$TMP"; echo "Done: $ROOT/NeuroOS.app"
