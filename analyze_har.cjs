const fs = require('fs');

const filename = process.argv[2];
if (!filename) {
    console.error('Usage: node analyze_har.cjs <filename>');
    process.exit(1);
}

const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
const entries = data.log.entries;

entries.forEach((entry, index) => {
    const req = entry.request;
    const res = entry.response;
    const resBody = res.content && res.content.text ? res.content.text : '';
    console.log(`[${index}] ${req.method} ${req.url} -> ${res.status} (Res size: ${resBody.length})`);
    
    if (req.url.includes('api')) {
        if (req.postData && req.postData.text) {
            console.log(`  Req Body: ${req.postData.text.substring(0, 500)}${req.postData.text.length > 500 ? '...' : ''}`);
        }
        if (resBody) {
             try {
                const body = JSON.parse(resBody);
                console.log(`  Res Body: ${JSON.stringify(body).substring(0, 500)}${JSON.stringify(body).length > 500 ? '...' : ''}`);
             } catch (e) {
                console.log(`  Res Body: (not JSON) ${resBody.substring(0, 200)}`);
             }
        }
        console.log('---');
    }
});
