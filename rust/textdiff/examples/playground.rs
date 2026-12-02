use std::path::Path;
use std::process::Command;
use std::time::Instant;

use serde::Deserialize;
use textdiff::{diff, Mode, Options};
use tiny_http::{Header, Method, Request, Response, Server};

const PAGE: &str = include_str!("playground.html");
const ADDR: &str = "127.0.0.1:5199";

#[derive(Deserialize)]
struct DiffRequest {
    before: String,
    after: String,
    prose: bool,
    context: Option<u32>,
}

fn main() {
    let server = Server::http(ADDR).expect("bind the playground port");
    println!("textdiff playground: http://{ADDR}");
    for request in server.incoming_requests() {
        let url = request.url().to_string();
        let result = match (request.method(), url.split('?').next().unwrap_or("")) {
            (Method::Get, "/") => reply(request, 200, "text/html; charset=utf-8", PAGE.into()),
            (Method::Post, "/diff") => run_diff(request),
            (Method::Get, "/git") => from_git(request, &url),
            _ => reply(request, 404, "text/plain", "not found".into()),
        };
        if let Err(e) = result {
            eprintln!("{url}: {e}");
        }
    }
}

fn run_diff(mut request: Request) -> std::io::Result<()> {
    let mut body = String::new();
    request.as_reader().read_to_string(&mut body)?;
    let input: DiffRequest = match serde_json::from_str(&body) {
        Ok(input) => input,
        Err(e) => return reply(request, 400, "text/plain", e.to_string()),
    };
    let options = Options {
        mode: if input.prose { Mode::Prose } else { Mode::Code },
        context: input.context,
        ..Options::default()
    };
    let started = Instant::now();
    let result = diff(&input.before, &input.after, &options);
    let micros = started.elapsed().as_micros() as u64;
    let diff_json = serde_json::to_string(&result).expect("a diff always serializes");
    let body = format!(
        r#"{{"micros":{micros},"bytes":{},"diff":{diff_json}}}"#,
        diff_json.len()
    );
    reply(request, 200, "application/json", body)
}

fn from_git(request: Request, url: &str) -> std::io::Result<()> {
    let param = |key: &str| query_param(url, key);
    let Some(path) = param("path") else {
        return reply(request, 400, "text/plain", "path is required".into());
    };
    let base = param("base").unwrap_or_else(|| "HEAD".into());
    let file = Path::new(&path);
    let (Some(dir), Some(name)) = (file.parent(), file.file_name()) else {
        return reply(request, 400, "text/plain", "not a file path".into());
    };
    let after = match std::fs::read_to_string(file) {
        Ok(text) => text,
        Err(e) => return reply(request, 404, "text/plain", e.to_string()),
    };
    let spec = format!("{base}:./{}", name.to_string_lossy());
    let before = match Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["show", &spec])
        .output()
    {
        Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout).into_owned(),
        Ok(out) => {
            let message = String::from_utf8_lossy(&out.stderr).into_owned();
            return reply(request, 404, "text/plain", message);
        }
        Err(e) => return reply(request, 500, "text/plain", e.to_string()),
    };
    let body = serde_json::json!({ "before": before, "after": after }).to_string();
    reply(request, 200, "application/json", body)
}

fn query_param(url: &str, key: &str) -> Option<String> {
    url.split_once('?')?
        .1
        .split('&')
        .filter_map(|pair| pair.split_once('='))
        .find(|(k, _)| *k == key)
        .map(|(_, v)| percent_decode(v))
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
                match hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                    Some(b) => {
                        out.push(b);
                        i += 2;
                    }
                    None => out.push(b'%'),
                }
            }
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn reply(request: Request, status: u16, content_type: &str, body: String) -> std::io::Result<()> {
    let header = Header::from_bytes("Content-Type", content_type).expect("a valid header");
    request.respond(
        Response::from_string(body)
            .with_status_code(status)
            .with_header(header),
    )
}
