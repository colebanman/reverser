import requests
import json

SUBDOMAINS = ["acme-f74f28b9", "acme-1fe013a2"]
BASE_URL = "https://dashboard.mintlify.com"

def test_endpoint(endpoint):
    url = f"{BASE_URL}{endpoint}"
    print(f"Testing {url}")
    try:
        r = requests.get(url, timeout=5)
        print(f"  Status: {r.status_code}")
        if r.status_code == 200:
            print(f"  Response: {r.text[:200]}")
    except Exception as e:
        print(f"  Error: {e}")

if __name__ == "__main__":
    endpoints = [
        "/api/org/main-deployments",
        "/api/org/main-deployment-subdomains",
        "/api/dashboard/org",
        "/api/dashboard/user",
        "/api/dashboard/deployment/acme-f74f28b9",
        "/api/autopilot/acme-f74f28b9/suggestions/count?status=open",
        "/api/dashboard/deployment/check-subdomain-availability?subdomain=acme-f74f28b9"
    ]
    for e in endpoints:
        test_endpoint(e)
