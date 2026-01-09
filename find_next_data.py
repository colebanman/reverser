import json
import sys

def find_next_data(har_path):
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
        if '/_next/data/' in url:
            results.append(f"[{i}] {url}")
            # Try to see the response content
            res = entry['response']
            if 'text' in res['content']:
                text = res['content']['text']
                if text:
                    results.append(f"  Response size: {len(text)}")
                    try:
                        data = json.loads(text)
                        # Look for sensitive keys in the data
                        results.append(f"  Keys: {list(data.get('pageProps', {}).keys())}")
                    except:
                        pass
                
    return results

if __name__ == "__main__":
    results = find_next_data('findings/dashboard.mintlify.com.session2.json')
    for r in results:
        print(r)
