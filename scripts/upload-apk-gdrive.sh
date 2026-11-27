#!/usr/bin/env bash
set -euo pipefail

APK_URL="${1:-https://expo.dev/artifacts/eas/6cEeCWHeT0TXoCe6zDkBP6mNv04Bof-2bUPIS-R84w8.apk}"
APP_VERSION="${2:-v1.0.0-beta.2}"
FOLDER_ID="1G6UrECTVAuxjbFL_m3rrmW5c1W1Pyvuy"
DEST_NAME="Kapy-${APP_VERSION}-android.apk"
RCLONE_BIN="${RCLONE_BIN:-$HOME/.local/bin/rclone}"
TMP_APK="/tmp/${DEST_NAME}"

echo "Downloading ${APK_URL} -> ${TMP_APK} ..."
curl -fL "$APK_URL" -o "$TMP_APK"

echo "Uploading ${DEST_NAME} to Google Drive folder ${FOLDER_ID} ..."
"$RCLONE_BIN" copyto "$TMP_APK" "gdrive:${DEST_NAME}" --drive-root-folder-id "$FOLDER_ID" --progress
rm -f "$TMP_APK"
echo "Done! Uploaded ${DEST_NAME} to Google Drive."
