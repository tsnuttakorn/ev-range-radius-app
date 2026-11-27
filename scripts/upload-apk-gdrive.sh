#!/usr/bin/env bash
set -euo pipefail

APK_URL="${1:-}"
APP_VERSION="${2:-v1.0.0-beta.2}"
FOLDER_ID="1G6UrECTVAuxjbFL_m3rrmW5c1W1Pyvuy"
DEST_NAME="Kapy-${APP_VERSION}-android.apk"
RCLONE_BIN="${RCLONE_BIN:-$HOME/.local/bin/rclone}"
TMP_APK="/tmp/${DEST_NAME}"

if ! "$RCLONE_BIN" listremotes | grep -q '^gdrive:'; then
  echo "Error: rclone remote 'gdrive:' is not configured yet."
  echo "Run once in your terminal: $RCLONE_BIN config create gdrive drive"
  exit 1
fi

if [[ -z "$APK_URL" || "$APK_URL" == "latest" ]]; then
  echo "Fetching latest FINISHED Android APK URL from EAS..."
  APK_URL=$(npx --yes eas-cli build:list --platform android --status finished --limit 1 --json --non-interactive | python3 -c '
import sys, json
text = sys.stdin.read()
data = json.loads(text[text.index("["):])
print(data[0]["artifacts"]["buildUrl"])
')
fi

echo "Downloading ${APK_URL} -> ${TMP_APK} ..."
curl -fL "$APK_URL" -o "$TMP_APK"

echo "Uploading ${DEST_NAME} to Google Drive folder ${FOLDER_ID} ..."
"$RCLONE_BIN" copyto "$TMP_APK" "gdrive:${DEST_NAME}" --drive-root-folder-id "$FOLDER_ID" --progress
rm -f "$TMP_APK"
echo "Done! Uploaded ${DEST_NAME} to Google Drive."
