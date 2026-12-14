#!/bin/bash
# Run on a Mac. Turns the "Inventory for Mac (...).zip" files next to this script into
# "Inventory for Mac (...).dmg" files: open one and drag Inventory into Applications.
# Uses only tools that come with macOS (ditto, codesign, hdiutil). Nothing is downloaded or installed.
set -euo pipefail
cd "$(dirname "$0")"

made=0
for zip in "Inventory for Mac ("*").zip"; do
  [ -f "$zip" ] || continue
  kind="${zip#Inventory for Mac (}"; kind="${kind%).zip}"
  out="Inventory for Mac ($kind).dmg"
  echo "Making $out ..."

  work="$(mktemp -d)"
  ditto -x -k "$zip" "$work/Inventory"            # keeps the app's internal links and permissions
  app="$work/Inventory/Inventory.app"
  [ -d "$app" ] || { echo "  Inventory.app not found inside $zip"; rm -rf "$work"; continue; }

  xattr -cr "$app"                                  # clear the "downloaded from the internet" flag
  # A local signature (not Apple's) so macOS offers "Open Anyway" instead of calling the app damaged.
  codesign --force --deep --sign - "$app" >/dev/null 2>&1 || echo "  (could not sign it; it will still open on this Mac)"

  ln -s /Applications "$work/Inventory/Applications" # the drag-to-Applications shortcut in the window
  rm -f "$out"
  hdiutil create -volname "Inventory" -srcfolder "$work/Inventory" -fs HFS+ -format UDZO -ov "$out" >/dev/null
  rm -rf "$work"
  echo "  Done."
  made=$((made + 1))
done

if [ "$made" -eq 0 ]; then
  echo "No \"Inventory for Mac (...).zip\" file found next to this script."
  exit 1
fi
echo
echo "Finished: $made disk image(s) are in this folder."
open .
