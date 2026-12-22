# Reads mail and saves drafts for one of the owner's AI helpers. Runs once per request in a container of
# its own; the request, with the password, comes in on stdin. Mail is opened read-only: nothing is
# marked as read, moved, deleted or sent. The only thing ever added is a draft.
import datetime, email, email.policy, email.utils, html, imaplib, ipaddress, json, re, ssl, sys, time

def fail(text):
    print(json.dumps({"error": str(text)[:300]})); sys.exit(0)

ask = json.load(sys.stdin); do, args = ask["do"], ask.get("args") or {}
imaplib._MAXLINE = 10_000_000

def connect():
    safe = ssl.create_default_context()
    if ask.get("local"):  # a mail program on this same computer signs its own certificate
        safe.check_hostname = False; safe.verify_mode = ssl.CERT_NONE
    host, port = ask["host"], int(ask["port"])
    if port == 993: box = imaplib.IMAP4_SSL(host, port, ssl_context=safe, timeout=30)
    else:
        box = imaplib.IMAP4(host, port, timeout=30)
        if "STARTTLS" in box.capabilities: box.starttls(safe)
        elif not ask.get("local"): fail("The mail server offers no safe connection on this port. Use port 993.")
    try: box.login(ask["user"], ask["password"])
    except imaplib.IMAP4.error: fail("The mail server did not accept the name or the password")
    return box

def quoted(name): return '"' + str(name).replace("\\", "\\\\").replace('"', '\\"') + '"'
def folders(box):
    out = []
    for line in box.list()[1] or []:
        m = re.match(rb'\((.*?)\) (?:"(?:\\.|[^"])*"|NIL) (.+)$', line if isinstance(line, bytes) else b"")
        if m: out.append((m[1].decode(), m[2].decode("utf-8", "replace").strip().strip('"')))
    return out
def pick(box, name):
    if re.search(r"[\r\n\0]", str(name)): fail("No such folder")
    if box.select(quoted(name), readonly=True)[0] != "OK": fail("No such folder. Folders: " + ", ".join(n for _, n in folders(box))[:200])
def number(v):
    if not re.fullmatch(r"\d{1,10}", str(v)): fail("id is the number mail_list shows")
    return str(v)
def words(part):
    try: return part.get_content()
    except Exception: return (part.get_payload(decode=True) or b"").decode("utf-8", "replace")
def text_of(m):
    part = m.get_body(preferencelist=("plain", "html"))
    if part is None: return ""
    t = words(part)
    if not isinstance(t, str): return ""
    if part.get_content_type() == "text/html":
        t = re.sub(r"(?is)<(script|style|head)\b.*?</\1>", " ", t); t = re.sub(r"(?i)<br\s*/?>|</(p|div|tr|li|h\d)>", "\n", t); t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    t = re.sub(r"[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]", "", t)
    return re.sub(r"\n\s*\n\s*\n+", "\n\n", re.sub(r"[ \t]+", " ", t)).strip()
def fetch(box, uid, what):
    got = box.uid("FETCH", uid, what)[1]
    for g in got or []:
        if isinstance(g, tuple): return g
    fail("No such message")
def head(m, n):
    try: return re.sub(r"\s+", " ", str(m.get(n, "")))[:300]
    except Exception: return ""

try:
    box = connect()
    if do == "check": out = {"folders": len(folders(box))}
    elif do == "list":
        pick(box, args.get("folder") or "INBOX"); want = []
        if args.get("unread"): want.append("UNSEEN")
        days = min(max(int(args.get("days") or 7), 1), 3650); since = datetime.date.today() - datetime.timedelta(days=days)
        want += ["SINCE", f"{since.day}-{['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][since.month - 1]}-{since.year}"]
        if args.get("words"): box.literal = str(args["words"])[:200].encode(); r = box.uid("SEARCH", "CHARSET", "UTF-8", *want, "TEXT")
        else: r = box.uid("SEARCH", *want)
        if r[0] != "OK": fail("The mail server could not search")
        ids = (r[1][0] or b"").split(); some = ids[-min(max(int(args.get("limit") or 20), 1), 40):][::-1]; rows = []
        for i in some:
            g = fetch(box, i.decode(), "(FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE)])"); m = email.message_from_bytes(g[1], policy=email.policy.default)
            rows.append({"id": i.decode(), "from": head(m, "From"), "subject": head(m, "Subject"), "date": head(m, "Date"), "unread": b"\\Seen" not in g[0]})
        out = {"found": len(ids), "messages": rows}
    elif do == "read":
        pick(box, args.get("folder") or "INBOX"); g = fetch(box, number(args.get("id")), "(BODY.PEEK[]<0.3000000>)"); m = email.message_from_bytes(g[1], policy=email.policy.default); t = text_of(m)
        out = {"from": head(m, "From"), "to": head(m, "To"), "subject": head(m, "Subject"), "date": head(m, "Date"), "text": t[:15000], "cut": len(t) > 15000, "attachments": [str(a.get_filename() or "without a name")[:120] for a in m.iter_attachments()][:20]}
    elif do == "draft":
        m = email.message.EmailMessage(policy=email.policy.SMTP); subject = str(args.get("subject") or "")[:300]; to = str(args.get("to") or "")[:500]
        if args.get("reply"):
            pick(box, args.get("folder") or "INBOX"); old = email.message_from_bytes(fetch(box, number(args["reply"]), "(BODY.PEEK[HEADER])")[1], policy=email.policy.default)
            if old.get("Message-ID"): m["In-Reply-To"] = m["References"] = head(old, "Message-ID")
            to = to or head(old, "Reply-To") or head(old, "From"); subject = subject or ("" if head(old, "Subject").lower().startswith("re:") else "Re: ") + head(old, "Subject")
        if not str(args.get("text") or "").strip(): fail("text: what the draft says")
        m["From"] = ask["user"]; m["Subject"] = re.sub(r"\s+", " ", subject); m["Date"] = email.utils.localtime(); m["Message-ID"] = email.utils.make_msgid(domain="smia.invalid")
        if to: m["To"] = re.sub(r"\s+", " ", to)
        m.set_content(str(args["text"])[:50000]); all = folders(box)
        where = next((n for f, n in all if "\\Drafts" in f), None) or next((n for _, n in all if re.search(r"(^|[./])(drafts?|utkast|kladder|entw.rfe|brouillons)$", n, re.I)), None)
        if not where: fail("The mailbox has no folder for drafts")
        if box.append(quoted(where), "(\\Draft)", imaplib.Time2Internaldate(time.time()), m.as_bytes())[0] != "OK": fail("The draft could not be saved")
        out = {"saved": where, "to": to, "subject": m["Subject"]}
    else: fail("Unknown request")
    print(json.dumps(out))
except (OSError, imaplib.IMAP4.error, ValueError) as e: fail("The mail server: " + (str(e) or type(e).__name__))
