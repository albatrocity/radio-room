#!/usr/bin/env bash
# Create the self-signed code-signing certificate that build.sh uses (ADR 0276). Run once per build Mac.
#
# macOS ties microphone and other permissions to an app's signature. With the same certificate on every
# build, those permissions survive an update.
#
# The key goes in the login keychain and only codesign may use it. The certificate is not added to the
# system's trusted certificates, because signing does not need that.
set -euo pipefail

NAME="${LR_SIGN_IDENTITY:-Listening Room Console}"
KEYCHAIN="$(security login-keychain | tr -d ' "')"

if security find-identity -p codesigning "$KEYCHAIN" | grep -qF "\"${NAME}\""; then
  echo "\"${NAME}\" already exists in ${KEYCHAIN}. Nothing to do."
  exit 0
fi

# The system OpenSSL writes a PKCS#12 file that the keychain can read.
OPENSSL=/usr/bin/openssl
umask 077
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

cat > "${WORK}/cert.cnf" <<CNF
[req]
distinguished_name = name
x509_extensions = signing
prompt = no
[name]
CN = ${NAME}
[signing]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
CNF

"$OPENSSL" req -x509 -newkey rsa:2048 -nodes -sha256 -days 7300 -config "${WORK}/cert.cnf" \
  -keyout "${WORK}/key.pem" -out "${WORK}/cert.pem" 2>/dev/null
"$OPENSSL" rand -hex 24 > "${WORK}/pass"
"$OPENSSL" pkcs12 -export -name "$NAME" -inkey "${WORK}/key.pem" -in "${WORK}/cert.pem" \
  -out "${WORK}/identity.p12" -passout "file:${WORK}/pass"
security import "${WORK}/identity.p12" -k "$KEYCHAIN" -f pkcs12 -P "$(cat "${WORK}/pass")" -T /usr/bin/codesign

echo "Created \"${NAME}\" in ${KEYCHAIN}."
echo "The first build asks to use the key. Enter your login password and choose Always Allow."
echo "To keep a backup, export it from Keychain Access. A new certificate means granting permissions again."
