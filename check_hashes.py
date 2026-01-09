import hashlib

def check_hashes(text):
    print(f"Checking hashes for: {text}")
    for alg in ['md5', 'sha1', 'sha256']:
        h = getattr(hashlib, alg)(text.encode()).hexdigest()
        print(f"  {alg:10}: {h[:8]}")

check_hashes("cbanman2000@gmail.com")
check_hashes("ACME")
check_hashes("acme")
check_hashes("cbanman2000")
check_hashes("Cole Ban")
