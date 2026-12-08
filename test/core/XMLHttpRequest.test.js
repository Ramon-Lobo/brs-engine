import http from "node:http";
import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { XMLHttpRequest } from "../../src/core/polyfill/XMLHttpRequest.ts";
const { pollUntil } = require("../testUtils/pollUntil");

// The Node XMLHttpRequest polyfill parses request URLs with the WHATWG URL API: `url.parse()` is
// deprecated (DEP0169), and on Node 24 its warning, printed from the background worker, hung the
// CLI. Node 22 only reports it with --pending-deprecation, so this asserts on Node 24 (CI).
describe("XMLHttpRequest polyfill", () => {
    let server;
    let port;
    const warnings = [];
    const onWarning = (warning) => warnings.push(warning.code ?? warning.name);

    beforeAll(async () => {
        server = http.createServer((req, res) => {
            if (req.url === "/redirect") {
                res.writeHead(302, { Location: "/text?x=1" });
                res.end();
            } else {
                res.writeHead(200, { "Content-Type": "text/plain" });
                res.end(`${req.headers.host} ${req.url}`);
            }
        });
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
        port = server.address().port;
        process.on("warning", onWarning);
    });

    afterAll(async () => {
        process.off("warning", onWarning);
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    });

    async function get(url) {
        const xhr = new XMLHttpRequest();
        let done = false;
        xhr.addEventListener("loadend", () => {
            done = true;
        });
        xhr.open("GET", url, true);
        xhr.send();
        expect(await pollUntil(() => done)).toBe(true);
        return xhr;
    }

    it("requests a URL's host, port, path and query", async () => {
        const xhr = await get(`http://127.0.0.1:${port}/text?a=b`);
        expect(xhr.status).toBe(200);
        expect(xhr.responseText).toBe(`127.0.0.1:${port} /text?a=b`);
    });

    it("follows a redirect", async () => {
        const xhr = await get(`http://127.0.0.1:${port}/redirect`);
        expect(xhr.responseText).toBe(`127.0.0.1:${port} /text?x=1`);
    });

    it("rejects an unsupported protocol", () => {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", "ftp://127.0.0.1/file", true);
        expect(() => xhr.send()).toThrow("Protocol not supported.");
    });

    it("emits no url.parse() deprecation warning", async () => {
        await new Promise((resolve) => setImmediate(resolve));
        expect(warnings).not.toContain("DEP0169");
    });
});

// The synchronous path blocks the calling thread in spawnSync, so its server must live in another process.
const SERVER_SCRIPT = `
const http = require('http');
const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
        const body = Buffer.concat(chunks);
        const url = new URL(req.url, 'http://x');
        if (url.pathname === '/text') {
            res.writeHead(200, { 'Content-Type': 'text/plain', 'X-Test': 'yes' });
            res.end('hello ' + req.method + ' ' + req.url);
        } else if (url.pathname === '/binary') {
            const b = Buffer.alloc(256 * 64);
            for (let i = 0; i < b.length; i++) b[i] = i % 256;
            res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
            res.end(b);
        } else if (url.pathname === '/large') {
            const size = Number(url.searchParams.get('mb')) * 1024 * 1024;
            res.writeHead(200);
            res.end(Buffer.alloc(size, 97));
        } else if (url.pathname === '/echo') {
            res.writeHead(201, { 'X-Len': String(body.length), 'X-Method': req.method, 'X-Type': req.headers['content-type'] || '' });
            res.end(body);
        } else if (url.pathname === '/status') {
            res.writeHead(Number(url.searchParams.get('code')));
            res.end('status body');
        } else if (url.pathname === '/redirect') {
            res.writeHead(Number(url.searchParams.get('code') || 302), { Location: url.searchParams.get('to') || '/text?r=1' });
            res.end();
        } else if (url.pathname === '/loop') {
            res.writeHead(302, { Location: '/loop' });
            res.end();
        } else if (url.pathname === '/empty') {
            res.writeHead(204);
            res.end();
        } else {
            res.writeHead(404);
            res.end('nope');
        }
    });
});
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
`;

/** Defunct (zombie) direct children of this process, from the process table (POSIX only). */
function zombieChildren() {
    const ps = spawnSync("ps", ["-A", "-o", "pid=,ppid=,stat="], { encoding: "utf8" });
    return ps.stdout
        .split("\n")
        .map((line) => line.trim().split(/\s+/))
        .filter(([, ppid, stat]) => Number(ppid) === process.pid && stat?.startsWith("Z"));
}

describe("XMLHttpRequest polyfill (synchronous)", () => {
    let serverProc;
    let base;

    beforeAll(async () => {
        serverProc = spawn(process.execPath, ["-e", SERVER_SCRIPT], { stdio: ["ignore", "pipe", "inherit"] });
        const port = await new Promise((resolve, reject) => {
            serverProc.stdout.once("data", (d) => resolve(Number(String(d).trim())));
            serverProc.once("error", reject);
        });
        base = `http://127.0.0.1:${port}`;
    });

    afterAll(async () => {
        serverProc.kill();
        await new Promise((resolve) => serverProc.once("exit", resolve));
    });

    function request(method, url, body, headers = {}) {
        const xhr = new XMLHttpRequest();
        xhr.open(method, url, false);
        for (const [name, value] of Object.entries(headers)) {
            xhr.setRequestHeader(name, value);
        }
        xhr.send(body);
        return xhr;
    }

    it("returns status, headers and text", () => {
        const xhr = request("GET", `${base}/text?a=b`);
        expect(xhr.status).toBe(200);
        expect(xhr.responseText).toBe("hello GET /text?a=b");
        expect(xhr.getResponseHeader("x-test")).toBe("yes");
        expect(xhr.readyState).toBe(xhr.DONE);
    });

    it("returns a binary body byte for byte", () => {
        const xhr = request("GET", `${base}/binary`);
        expect(xhr.status).toBe(200);
        expect(xhr.response.length).toBe(256 * 64);
        for (let i = 0; i < xhr.response.length; i++) {
            if (xhr.response[i] !== i % 256) {
                throw new Error(`byte ${i} differs`);
            }
        }
    });

    it("returns non-2xx statuses with their body and an empty 204", () => {
        expect(request("GET", `${base}/status?code=404`).status).toBe(404);
        const err = request("GET", `${base}/status?code=500`);
        expect(err.status).toBe(500);
        expect(err.responseText).toBe("status body");
        const empty = request("GET", `${base}/empty`);
        expect(empty.status).toBe(204);
        expect(empty.response.length).toBe(0);
    });

    it("sends a POST body, including quotes, newlines and multi-byte text", () => {
        const text = 'it\'s "quoted"\nline2 \\ caf\u00e9 \u{1F600}';
        const xhr = request("POST", `${base}/echo`, text, { "Content-Type": "application/json" });
        expect(xhr.status).toBe(201);
        expect(xhr.responseText).toBe(text);
        expect(xhr.getResponseHeader("x-method")).toBe("POST");
        expect(xhr.getResponseHeader("x-type")).toBe("application/json");
        expect(xhr.getResponseHeader("x-len")).toBe(String(Buffer.byteLength(text)));
    });

    it("sends a very large POST body (beyond any command-line limit)", () => {
        const text = "x".repeat(3 * 1024 * 1024);
        const xhr = request("POST", `${base}/echo`, text);
        expect(xhr.status).toBe(201);
        expect(xhr.getResponseHeader("x-len")).toBe(String(text.length));
        expect(xhr.responseText.length).toBe(text.length);
    });

    it("follows redirects (302, 307, 303 as GET) and updates the final path", () => {
        expect(request("GET", `${base}/redirect`).responseText).toBe("hello GET /text?r=1");
        const post307 = request("POST", `${base}/redirect?code=307&to=/echo`, "abc");
        expect(post307.status).toBe(201);
        expect(post307.responseText).toBe("abc");
        const post303 = request("POST", `${base}/redirect?code=303&to=/text`, "abc");
        expect(post303.status).toBe(200);
        expect(post303.responseText).toBe("hello GET /text");
    });

    it("fails with 503 after too many redirects", () => {
        const xhr = request("GET", `${base}/loop`);
        expect(xhr.status).toBe(503);
        expect(xhr.statusText).toBe("Too many redirects");
    });

    it("reports a refused connection as a 503 error with the error code", () => {
        const closed = spawnSync(
            process.execPath,
            [
                "-e",
                "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})",
            ],
            { encoding: "utf8" }
        );
        const xhr = request("GET", `http://127.0.0.1:${closed.stdout.trim()}/x`);
        expect(xhr.status).toBe(503);
        expect(xhr.statusText).toBe("ECONNREFUSED");
        expect(xhr.readyState).toBe(xhr.DONE);
    });

    it("reports an unresolvable host as a 503 error", () => {
        const xhr = request("GET", "http://no-such-host.invalid/x");
        expect(xhr.status).toBe(503);
        expect(xhr.statusText).not.toBe("");
    });

    it("returns a response larger than the default spawnSync buffer", () => {
        const xhr = request("GET", `${base}/large?mb=24`);
        expect(xhr.status).toBe(200);
        expect(xhr.response.length).toBe(24 * 1024 * 1024);
        expect(xhr.responseText.length).toBe(24 * 1024 * 1024);
    });

    it("leaves no temp files in the working directory", () => {
        request("GET", `${base}/text`);
        const leftovers = fs.readdirSync(process.cwd()).filter((name) => name.startsWith(".node-xhr-"));
        expect(leftovers).toEqual([]);
    });

    it.skipIf(process.platform === "win32")("leaves no defunct child processes after many requests", () => {
        for (let i = 0; i < 40; i++) {
            expect(request("GET", `${base}/text?i=${i}`).status).toBe(200);
        }
        expect(zombieChildren()).toEqual([]);
    });
});
