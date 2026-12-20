#!/bin/sh
# Stamps a new ?v= on the shared code so phones load the latest version
# straight after an update instead of a cached copy. Run before each commit.
V=$(date -u +%Y%m%d%H%M)
sed -i -E "s#\"\./core\.js(\?v=[0-9]+)?\"#\"./core.js?v=$V\"#g" grain.html chemicals.html workshop.html ask.html spray.html paddocks.html rain.html
sed -i -E "s#\"\./firebase-config\.js(\?v=[0-9]+)?\"#\"./firebase-config.js?v=$V\"#g" app.js core.js
sed -i -E "s#\"\./farmdata\.js(\?v=[0-9]+)?\"#\"./farmdata.js?v=$V\"#g" app.js
sed -i -E "s#\"\./chemlabel\.js(\?v=[0-9]+)?\"#\"./chemlabel.js?v=$V\"#g" spray.html chemicals.html
sed -i -E "s#src=\"app\.js(\?v=[0-9]+)?\"#src=\"app.js?v=$V\"#g" index.html
sed -i -E "s#href=\"wide\.css(\?v=[0-9]+)?\"#href=\"wide.css?v=$V\"#g" index.html grain.html workshop.html chemicals.html spray.html ask.html paddocks.html rain.html

# auto-update check: pages compare their BUILD with version.json and reload when it changes
sed -i -E "s#^const BUILD = \"[0-9]*\";#const BUILD = \"$V\";#" core.js app.js
printf '{"v":"%s"}\n' "$V" > version.json
echo "version $V"
