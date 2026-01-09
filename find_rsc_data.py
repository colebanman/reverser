import json
import sys

def find_rsc_data(har_path):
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
        if '_rsc=' in url:
            results.append(f"[{i}] {url}")
            res = entry['response']
            if 'text' in res['content']:
                text = res['content']['text']
                if text:
                    results.append(f"  Response size: {len(text)}")
                    # RSC is often not JSON, it's a stream format.
                    # But we can look for sensitive strings in it.
                    keywords = ['secret', 'token', 'key', 'password', 'internal', 'github']
                    for kw in keywords:
                        if kw.lower() in text.lower():
                            results.append(f"  MATCH: Found keyword '{kw}'")
                            # Extract context
                            idx = text.lower().find(kw.lower())
                            context = text[max(0, idx-50):min(len(text), idx+100)]
                            results.append(f"    Context: ...{context}...")
                
    return results

if __name__ == "__main__":
    results = find_rsc_data('findings/dashboard.mintlify.com.session2.json')
    for r in results:
        print(r)
