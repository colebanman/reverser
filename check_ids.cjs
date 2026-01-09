const fs = require('fs');
const content = fs.readFileSync('findings/dashboard.mintlify.com.session2.json', 'utf8');
const id1 = '695c5505aebc7104178aa561';
const id2 = '695c5567aebc7104178aadbf';

const lines = content.split('\n');
lines.forEach((l, i) => {
    if (l.includes(id1) || l.includes(id2)) {
        if (l.includes('"url"')) {
            console.log(`Line ${i+1}: ${l.trim()}`);
        }
    }
});
