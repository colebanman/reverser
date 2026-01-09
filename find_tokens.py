import json
import sys

def search_auth(har_path):
    try:
        with open(har_path, 'r', encoding='utf-8') as f:
            har_data = json.load(f)
    except:
        with open(har_path, 'r', encoding='utf-16') as f:
            har_data = json.load(f)
            
    entries = har_data['log']['entries']
    
    potential_tokens = set()
    
    for entry in entries:
        req = entry['request']
        res = entry['response']
        
        # Check all headers for both request and response
        for h in req['headers']:
            name = h['name'].lower()
            if name in ['authorization', 'cookie', 'x-auth-token', 'x-session-id', 'token']:
                potential_tokens.add(f"REQ HEADER {h['name']}: {h['value'][:50]}...")
        
        for h in res['headers']:
            name = h['name'].lower()
            if name in ['set-cookie', 'x-auth-token', 'token']:
                potential_tokens.add(f"RES HEADER {h['name']}: {h['value'][:50]}...")
                
        # Check response body for tokens if it's JSON
        if 'text' in res['content']:
            text = res['content']['text']
            if text and ('token' in text.lower() or 'session' in text.lower()):
                try:
                    data = json.loads(text)
                    # Recursively search for token-like keys
                    def find_keys(d):
                        if isinstance(d, dict):
                            for k, v in d.items():
                                if 'token' in k.lower() or 'session' in k.lower() or 'secret' in k.lower():
                                    potential_tokens.add(f"RES BODY KEY {k}: {str(v)[:50]}...")
                                find_keys(v)
                        elif isinstance(d, list):
                            for item in d:
                                find_keys(item)
                    find_keys(data)
                except:
                    pass
                    
    return list(potential_tokens)

if __name__ == "__main__":
    tokens = search_auth('findings/dashboard.mintlify.com.session2.json')
    for t in tokens:
        print(t)
