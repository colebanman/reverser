import requests
import json

def test_unauthenticated():
    url = "https://dashboard.mintlify.com/api/org/main-deployments"
    try:
        response = requests.get(url, timeout=10)
        print(f"GET {url}")
        print(f"Status: {response.status_code}")
        print(f"Response: {response.text[:200]}")
        print(f"CORS Header: {response.headers.get('Access-Control-Allow-Origin', 'None')}")
    except Exception as e:
        print(f"Error: {e}")

if __name__ == "__main__":
    test_unauthenticated()
