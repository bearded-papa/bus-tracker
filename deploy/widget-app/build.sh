#!/bin/sh
# Builds the widget app without Android Studio or Gradle.
#   ./build.sh <android.jar> <r8.jar> <keystore> <output.apk>      (the keystore password is read from KEYSTORE_PASS)
# Needs aapt2, zipalign and apksigner (Ubuntu: apt install aapt zipalign apksigner) and a JDK, 11 or newer.
# android.jar: platforms/android-34/android.jar from the Android SDK, or Robolectric's android-all 14 jar from Maven Central.
# r8.jar: https://storage.googleapis.com/r8-releases/raw/8.7.18/r8lib.jar
# An update only installs over the old app when it is signed with the same keystore. Never commit the keystore.
set -eu
[ $# -eq 4 ] || { sed -n '2,8p' "$0"; exit 2; }
: "${KEYSTORE_PASS:?set KEYSTORE_PASS}"; export KEYSTORE_PASS
here=$(cd "$(dirname "$0")" && pwd); w=$(mktemp -d); trap 'rm -rf "$w"' EXIT
code=$(cat "$here/version" | cut -d' ' -f1); name=$(cat "$here/version" | cut -d' ' -f2)
mkdir "$w/gen" "$w/cls" "$w/dex"
aapt2 compile --dir "$here/res" -o "$w/res.zip"
aapt2 link -I "$1" --manifest "$here/AndroidManifest.xml" --min-sdk-version 29 --target-sdk-version 34 --version-code "$code" --version-name "$name" --java "$w/gen" -o "$w/base.apk" "$w/res.zip"
javac --release 11 -Xlint:-options -cp "$1" -d "$w/cls" $(find "$here/src" "$w/gen" -name '*.java')
java -cp "$2" com.android.tools.r8.D8 --release --min-api 29 --lib "$1" --output "$w/dex" $(find "$w/cls" -name '*.class')
(cd "$w/dex" && jar uf "$w/base.apk" classes.dex)
zipalign -f 4 "$w/base.apk" "$w/aligned.apk"
apksigner sign --ks "$3" --ks-pass env:KEYSTORE_PASS --out "$4" "$w/aligned.apk"
apksigner verify --print-certs "$4" | head -2
