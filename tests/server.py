import http.server
import socketserver
import urllib.parse
import sys

class VulnerableHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        parsed_url = urllib.parse.urlparse(self.path)
        params = urllib.parse.parse_qs(parsed_url.query)
        
        if parsed_url.path == "/search":
            query = params.get('q', [''])[0]
            self.send_response(200)
            self.send_header("Content-type", "text/html")
            self.send_header("X-XSS-Protection", "0") # Disable browser XSS protection for demo
            self.end_headers()
            
            # Reflected XSS Vulnerability: 'query' is rendered directly into HTML
            html = f"""
            <!DOCTYPE html>
            <html>
            <head>
                <title>Search Results</title>
                <style>
                    body {{ font-family: sans-serif; margin: 2rem; }}
                    .query {{ color: #d32f2f; font-weight: bold; }}
                </style>
            </head>
            <body>
                <h1>Search Results</h1>
                <p>You searched for: <span class="query">{query}</span></p>
                <div style="background: #f5f5f5; padding: 1rem; border-radius: 4px;">
                    No results found for your query.
                </div>
                <br>
                <a href="/">Back to Search</a>
            </body>
            </html>
            """
            self.wfile.write(html.encode())
        else:
            self.send_response(200)
            self.send_header("Content-type", "text/html")
            self.end_headers()
            html = """
            <!DOCTYPE html>
            <html>
            <head>
                <title>SecureSearch (Beta)</title>
                <style>
                    body {{ font-family: sans-serif; margin: 2rem; display: flex; flex-direction: column; align-items: center; }}
                    form {{ margin-top: 2rem; border: 1px solid #ccc; padding: 2rem; border-radius: 8px; }}
                    input {{ padding: 0.5rem; width: 300px; }}
                    button {{ padding: 0.5rem 1rem; cursor: pointer; }}
                </style>
            </head>
            <body>
                <h1>SecureSearch</h1>
                <p>The world's most "secure" search engine.</p>
                <form action="/search" method="get">
                    <input type="text" name="q" id="search-input" placeholder="Enter keywords...">
                    <button type="submit" id="search-button">Search</button>
                </form>
            </body>
            </html>
            """
            self.wfile.write(html.encode())

if __name__ == "__main__":
    PORT = 5000
    if len(sys.argv) > 1:
        PORT = int(sys.argv[1])
        
    # Allow port reuse to avoid "Address already in use" errors during testing
    socketserver.TCPServer.allow_reuse_address = True
    
    with socketserver.TCPServer(("", PORT), VulnerableHandler) as httpd:
        print(f"[*] Reverser Test Server running at http://localhost:{PORT}")
        print(f"[*] Vulnerability: Reflected XSS on /search?q=")
        print(f"[*] Press Ctrl+C to stop")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n[!] Stopping server...")
            httpd.server_close()
