import json
import sys

def search_string(har_path, search_str):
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
        
        for h in req['headers']:
            if search_str in h['value'].lower() or search_str in h['name'].lower():
                results.append(f"Entry {i} REQ HEADER {h['name']}: {h['value']}")
        
        for h in res['headers']:
            if search_str in h['value'].lower() or search_str in h['name'].lower():
                results.append(f"Entry {i} RES HEADER {h['name']}: {h['value']}")
                
    return results

if __name__ == "__main__":
    search = sys.argv[1] if len(sys.argv) > 1 else 'stytch'
    results = search_string('findings/dashboard.mintlify.com.session2.json', search)
    for r in results:
        print(r)
