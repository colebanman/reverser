const fs = require('fs');
const data = JSON.parse(fs.readFileSync('findings/dashboard.mintlify.com.session2.json', 'utf8'));
data.log.entries.forEach((e, i) => {
    e.response.headers.forEach(h => {
        if (h.name.toLowerCase() === 'set-cookie') {
            console.log(`Entry ${i} [${e.request.url}] Set-Cookie: ${h.value}`);
        }
    });
});
