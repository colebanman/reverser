import json
import sys

def list_success_api(har_path):
    try:
        with open(har_path, 'r', encoding='utf-8') as f:
            har_data = json.load(f)
    except:
        with open(har_path, 'r', encoding='utf-16') as f:
            har_data = json.load(f)
            
    entries = har_data['log']['entries']
    
    results = []
    
    for i, entry in enumerate(entries):
        url = entry['request']['url']
        status = entry['response']['status']
        if 'dashboard.mintlify.com/api/' in url and status == 200:
            results.append(f"[{i}] {url} -> {status}")
            # Show response keys if JSON
            res = entry['response']
            if 'text' in res['content']:
                text = res['content']['text']
                if text:
                    try:
                        data = json.loads(text)
                        if isinstance(data, dict):
                            results.append(f"  Keys: {list(data.keys())}")
                        elif isinstance(data, list) and len(data) > 0:
                            results.append(f"  List of items with keys: {list(data[0].keys())}")
                    except:
                        pass
                
    return results

if __name__ == "__main__":
    results = list_success_api('findings/dashboard.mintlify.com.session2.json')
    for r in results:
        print(r)
