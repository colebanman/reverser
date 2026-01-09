const fs = require('fs');
const content = fs.readFileSync('findings/dashboard.mintlify.com.session2.json', 'utf8');

const endpoints = new Set();

// Match potential API endpoints in strings or templates
const regexes = [
    /\/api\/[^\s"']+/g,
    /["']\/api\/[^\s"']+/g
];

regexes.forEach(re => {
    const matches = content.match(re);
    if (matches) {
        matches.forEach(m => {
            let url = m.replace(/["']/g, '');
            // Clean up template literals
            url = url.split('`')[0].split('${')[0];
            if (url.endsWith('`')) url = url.slice(0, -1);
            if (url.length > 5 && url.length < 100) {
                endpoints.add(url);
            }
        });
    }
});

console.log('--- Found Endpoints ---');
console.log([...endpoints].sort().join('\n'));

// Search for sensitive keywords in responses
const keywords = ['admin', 'internal', 'secret', 'password', 'token', 'key'];
console.log('\n--- Keyword Search ---');
keywords.forEach(kw => {
    const count = (content.match(new RegExp(kw, 'gi')) || []).length;
    console.log(`${kw}: ${count}`);
});

// Look for specific patterns like IDOR targets
const subdomains = [...content.matchAll(/subdomain":"([^"]+)"/g)].map(m => m[1]);
console.log('\n--- Subdomains ---');
console.log([...new Set(subdomains)]);
