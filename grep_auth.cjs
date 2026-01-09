const fs = require('fs');
const content = fs.readFileSync('findings/dashboard.mintlify.com.session2.json', 'utf8');
const lines = content.split('\n');
lines.forEach((l, i) => {
    if (l.toLowerCase().includes('authorization')) {
        console.log(`Line ${i+1}: ${l.trim()}`);
    }
});
