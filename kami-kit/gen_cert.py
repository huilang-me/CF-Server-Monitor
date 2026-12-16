#!/usr/bin/env python3
"""gen_cert.py — 为伪造验证服务器生成自签证书（带域名 SAN）

用法: python3 gen_cert.py verify.example.com [--out-dir certs]
产出: cert.pem（给 fake_kami_server --cert）、key.pem（--key）、cert.cer（导入系统根证书）
优先用 cryptography 库；没有就调用 openssl 命令行。
"""
import argparse
import ipaddress
import shutil
import subprocess
from pathlib import Path


def via_cryptography(domain: str, out: Path) -> None:
    import datetime
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, domain)])
    try:
        san = [x509.IPAddress(ipaddress.ip_address(domain))]
    except ValueError:
        san = [x509.DNSName(domain)]
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name).issuer_name(name).public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=3650))
        .add_extension(x509.SubjectAlternativeName(san), critical=False)
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .sign(key, hashes.SHA256())
    )
    (out / "key.pem").write_bytes(key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL,
        serialization.NoEncryption()))
    pem = cert.public_bytes(serialization.Encoding.PEM)
    (out / "cert.pem").write_bytes(pem)
    (out / "cert.cer").write_bytes(pem)


def via_openssl(domain: str, out: Path) -> None:
    openssl = shutil.which("openssl")
    if not openssl:
        raise RuntimeError("找不到 openssl，也没有 cryptography 库；请先 pip install cryptography")
    try:
        ipaddress.ip_address(domain)
        san = f"IP:{domain}"
    except ValueError:
        san = f"DNS:{domain}"
    cfg = out / "openssl.cnf"
    cfg.write_text(f"""[req]
distinguished_name = dn
x509_extensions = v3
prompt = no
[dn]
CN = {domain}
[v3]
subjectAltName = {san}
basicConstraints = critical,CA:TRUE
keyUsage = critical,digitalSignature,keyEncipherment,keyCertSign
""", encoding="utf-8")
    try:
        res = subprocess.run(
            [openssl, "req", "-x509", "-newkey", "rsa:2048", "-nodes",
             "-keyout", str(out / "key.pem"), "-out", str(out / "cert.pem"),
             "-days", "3650", "-config", str(cfg)],
            capture_output=True, text=True)
        if res.returncode != 0:
            raise RuntimeError("openssl 失败: " + res.stderr.strip())
        shutil.copyfile(out / "cert.pem", out / "cert.cer")
    finally:
        cfg.unlink(missing_ok=True)


def main():
    ap = argparse.ArgumentParser(description="生成带 SAN 的自签证书")
    ap.add_argument("domain", help="验证接口域名，如 verify.example.com")
    ap.add_argument("--out-dir", default=".")
    args = ap.parse_args()
    out = Path(args.out_dir).resolve()
    out.mkdir(parents=True, exist_ok=True)
    try:
        via_cryptography(args.domain, out)
        how = "cryptography"
    except ImportError:
        via_openssl(args.domain, out)
        how = "openssl"
    print(f"[+] 已生成 ({how}): {out / 'cert.pem'}  {out / 'key.pem'}  {out / 'cert.cer'}")
    print("[*] Windows 管理员导入根证书:        certutil -addstore -f root cert.cer")
    print("[*] macOS 信任根证书:  sudo security add-trusted-cert -d -r trustRoot "
          "-k /Library/Keychains/System.keychain cert.cer")
    print("[*] 启动假服务器: python3 fake_kami_server.py --config responses.json "
          "--port 443 --cert cert.pem --key key.pem")


if __name__ == "__main__":
    main()
