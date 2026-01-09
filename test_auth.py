import requests

def test_unauthenticated(url):
    print(f"Testing {url}...")
    try:
        response = requests.get(url, timeout=10)
        print(f"  Status: {response.status_code}")
        print(f"  Body: {response.text[:200]}")
        return response
    except Exception as e:
        print(f"  Error: {e}")
        return None

urls = [
    "https://dashboard.mintlify.com/api/org/main-deployments",
    "https://dashboard.mintlify.com/api/autopilot/acme-f74f28b9/suggestions/count?status=open",
    "https://dashboard.mintlify.com/api/autopilot/acme-1fe013a2/suggestions/count?status=open"
]

for url in urls:
    test_unauthenticated(url)
    print("-" * 20)
