import json
import sys

def extract_session_info(har_path):
    try:
        with open(har_path, 'r', encoding='utf-8') as f:
            har_data = json.load(f)
    except UnicodeDecodeError:
        with open(har_path, 'r', encoding='utf-16') as f:
            har_data = json.load(f)
    
    entries = har_data['log']['entries']
    print(f"Total entries: {len(entries)}")
    
    auth_info = {}
    
    for i, entry in enumerate(entries):
        request = entry['request']
        url = request['url']
        
        # Look for any request that has a cookie or authorization header
        headers = {h['name'].lower(): h['value'] for h in request['headers']}
        
        if 'cookie' in headers or 'authorization' in headers:
            # We specifically want dashboard.mintlify.com
            if 'dashboard.mintlify.com' in url:
                print(f"Found auth candidate in entry {i}: {url}")
                auth_info['headers'] = {
                    'User-Agent': headers.get('user-agent', ''),
                    'Accept': headers.get('accept', ''),
                }
                if 'cookie' in headers:
                    auth_info['headers']['Cookie'] = headers['cookie']
                if 'authorization' in headers:
                    auth_info['headers']['Authorization'] = headers['authorization']
                
                # Copy other common headers
                for h in ['content-type', 'referer', 'origin']:
                    if h in headers:
                        auth_info['headers'][h.capitalize()] = headers[h]
                
                auth_info['url_example'] = url
                return auth_info # Return the first one we find
                
    return auth_info

if __name__ == "__main__":
    har_file = 'findings/dashboard.mintlify.com.session2.json'
    info = extract_session_info(har_file)
    if info:
        # Don't print the whole cookie to stdout for privacy/cleanliness, just confirmation
        headers_to_print = info['headers'].copy()
        if 'Cookie' in headers_to_print:
            headers_to_print['Cookie'] = headers_to_print['Cookie'][:50] + "..."
        print(json.dumps({'headers': headers_to_print, 'url_example': info.get('url_example')}, indent=2))
        
        # Write the full headers to a temporary file for the test script to use
        with open('session_auth.json', 'w') as f:
            json.dump(info['headers'], f)
    else:
        print("No auth info found.")
