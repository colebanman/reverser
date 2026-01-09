import json
import sys

def search_bodies(har_path, search_str):
    try:
        with open(har_path, 'r', encoding='utf-8') as f:
            har_data = json.load(f)
    except:
        with open(har_path, 'r', encoding='utf-16') as f:
            har_data = json.load(f)
            
    entries = har_data['log']['entries']
    search_str = search_str.lower()
    
    results = []
    
    for i, entry in enumerate(entries):
        req = entry['request']
        res = entry['response']
        
        # Search request body
        if 'postData' in req and 'text' in req['postData']:
            if search_str in req['postData']['text'].lower():
                results.append(f"Entry {i} REQ BODY: {req['postData']['text'][:200]}...")
        
        # Search response body
        if 'text' in res['content']:
            if res['content']['text'] and search_str in res['content']['text'].lower():
                results.append(f"Entry {i} RES BODY: {res['content']['text'][:200]}...")
                
    return results

if __name__ == "__main__":
    search = sys.argv[1]
    results = search_bodies('findings/dashboard.mintlify.com.session2.json', search)
    for r in results:
        print(r)
