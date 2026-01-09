const fs = require('fs');
const data = JSON.parse(fs.readFileSync('findings/dashboard.mintlify.com.session2.json', 'utf8'));
data.log.entries.forEach((e, i) => {
    e.request.headers.forEach(h => {
        if (h.name.toLowerCase() === 'authorization' || h.name.toLowerCase() === 'cookie') {
            console.log(`Entry ${i} [${e.request.url}]: ${h.name}: ${h.value}`);
        }
    });
});
