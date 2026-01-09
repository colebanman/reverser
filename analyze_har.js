const fs = require('fs');

const filename = process.argv[2];
if (!filename) {
    console.error('Usage: node analyze_har.js <filename>');
    process.exit(1);
}

const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
const entries = data.log.entries;

entries.forEach((entry, index) => {
    const req = entry.request;
    const res = entry.response;
    if (req.url.includes('api')) {
        console.log(`[${index}] ${req.method} ${req.url} -> ${res.status}`);
        if (req.postData && req.postData.text) {
            console.log(`  Req Body: ${req.postData.text.substring(0, 500)}${req.postData.text.length > 500 ? '...' : ''}`);
        }
        if (res.content && res.content.text) {
             try {
                const body = JSON.parse(res.content.text);
                console.log(`  Res Body: ${JSON.stringify(body).substring(0, 500)}${JSON.stringify(body).length > 500 ? '...' : ''}`);
             } catch (e) {
                // console.log(`  Res Body: (not JSON) ${res.content.text.substring(0, 200)}`);
             }
        }
        console.log('---');
    }
});
