#!/usr/bin/env python3
"""只读提取本地发票文件或文件夹的票面台账（cloudhouse-reimbursement-submit）。

用法：python3 extract_invoices.py <文件或文件夹> [--out PATH]
默认 JSON 输出到 stdout，--out 时只新建台账并打印摘要。源文件严格只读，
zip 解压仅落 tempfile（/tmp）。图片不 OCR，只标 needs_visual 交 agent 目视。
解析失败不猜、不用文件名兜底：缺失字段置 null 并标 needs_visual。
needs_visual 存在时仍 exit 0；仅用法/IO 错误非零。
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

NO_RE = re.compile(r'(?<!\d)\d{20}(?!\d)')
DATE_RE = re.compile(r'开票日期[：:]\s*(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日')
TOTAL_RE = re.compile(r'[（(]小写[）)]\s*[¥￥]\s*((?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]{1,2})?)(?![\d.,])')
ITEM_RE = re.compile(r'\*[^*\n]+\*([^*\n\s]+)')
NAME_SPLIT = re.compile(r'名\s*称[：:]')
CJK_FRAG = re.compile(r'[一-鿿]{1,4}')
AMT_HINT_RE = re.compile(r'\d+\.\d{2}')
IMAGE_EXT = {'.jpg', '.jpeg', '.png'}
MAX_ZIP_DEPTH = 2
MAX_ZIP_FILES = 1000
MAX_ZIP_BYTES = 512 * 1024 * 1024


def scan_folder(root):
    if root.is_file():
        yield root
        return
    def fail(error):
        raise error
    for directory, folders, files in os.walk(root, onerror=fail):
        folders[:] = sorted(name for name in folders if not name.startswith('.') and name != '__MACOSX')
        for name in sorted(files):
            p = Path(directory) / name
            if not name.startswith('.') and not p.is_symlink() and p.is_file():
                yield p


def safe_zip_name(raw):
    try:
        name = raw.encode('cp437').decode('gbk')
    except UnicodeError:
        try:
            name = raw.encode('cp437').decode('utf-8')
        except UnicodeError:
            name = raw
    return name


def extract_zip(path, dest, budget):
    """每个条目单独落盘，保留原名，同名发票不互相覆盖。"""
    out = []
    with zipfile.ZipFile(path) as z:
        for index, info in enumerate(z.infolist()):
            if info.is_dir():
                continue
            name = safe_zip_name(info.filename).replace('\\', '/')
            if name.startswith('/') or '..' in Path(name).parts or re.match(r'^[A-Za-z]:', name):
                raise ValueError('不安全的压缩包路径')
            if any(part.startswith('.') or part == '__MACOSX' for part in Path(name).parts):
                continue
            budget['files'] -= 1
            budget['bytes'] -= info.file_size
            if min(budget.values()) < 0:
                raise ValueError('压缩包文件数或展开体积超限，请分批处理')
            folder = dest / str(index)
            folder.mkdir(mode=0o700)
            target = folder / Path(name).name
            with z.open(info) as source, target.open('xb') as output:
                shutil.copyfileobj(source, output)
            out.append((name, target))
    return out


def pdf_text(path):
    exe = shutil.which('pdftotext') or 'pdftotext'
    try:
        r = subprocess.run([exe, '-layout', str(path), '-'],
                           capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if r.returncode != 0:
        return None
    return r.stdout.decode('utf-8', errors='replace')


def parse_invoice(text):
    """best-effort 解析票面；品名可能被排版截断，关键字段以 agent 目视复核为准。"""
    got = {'invoice_no': None, 'date': None, 'seller': None,
           'item': None, 'total': None}
    reasons = []
    nos = sorted(set(NO_RE.findall(text)))
    if len(nos) == 1:
        got['invoice_no'] = nos[0]
    else:
        reasons.append('20位号码缺失或多个(%d)' % len(nos))
    dates = set(DATE_RE.findall(text))
    if len(dates) == 1:
        try:
            got['date'] = date(*map(int, dates.pop())).isoformat()
        except ValueError:
            reasons.append('开票日期无效')
    else:
        reasons.append('开票日期缺失或不唯一')
    lines = text.splitlines()
    for line in lines:
        if '名' not in line or '称' not in line:
            continue
        parts = [s.strip() for s in NAME_SPLIT.split(line)[1:]]
        parts = [re.sub(r'\s*\d+\s*$', '', s) for s in parts if s]
        parts = [re.sub(r'[购销方售信]+$', '', s).strip() for s in parts]
        parts = [s for s in parts if s]
        if len(parts) >= 2:
            got['seller'] = parts[-1]
            break
        if len(parts) == 1 and '销' in line:
            got['seller'] = parts[0]
            break
    if not got['seller']:
        reasons.append('销售方缺失')
    m = ITEM_RE.search(text)
    if m:
        item = m.group(1)
        idx = next((i for i, l in enumerate(lines) if m.group(0) in l), None)
        if idx is not None:
            nxt = next((l.strip() for l in lines[idx + 1:] if l.strip()), '')
            if CJK_FRAG.fullmatch(nxt):
                item += nxt
        got['item'] = item
    else:
        reasons.append('品名缺失')
    totals = {s.replace(',', '') for s in TOTAL_RE.findall(text)}
    if len(totals) == 1:
        try:
            got['total'] = str(Decimal(totals.pop()))
        except InvalidOperation:
            reasons.append('价税合计解析失败')
    else:
        reasons.append('价税合计缺失或不唯一')
    return got, reasons


def filename_hints(path):
    stem = path.stem
    hints = {'no': None, 'amounts': AMT_HINT_RE.findall(stem), 'item': None}
    m = NO_RE.search(stem)
    if m:
        hints['no'] = m.group(0)
    head = re.split(r'[_\-]', stem)[0]
    if head and re.search(r'[一-鿿]', head):
        hints['item'] = head
    return hints


def mismatches(got, hints):
    out = []
    if hints['no'] and got['invoice_no'] and hints['no'] != got['invoice_no']:
        out.append('文件名号码%s≠票面号码%s' % (hints['no'], got['invoice_no']))
    if hints['amounts'] and got['total'] and Decimal(got['total']) not in map(Decimal, hints['amounts']):
        out.append('文件名金额%s与票面价税合计%s不符(文件名可能为未税或旧值)'
                   % ('/'.join(hints['amounts']), got['total']))
    if hints['item'] and got['item']:
        if hints['item'] not in got['item'] and got['item'] not in hints['item']:
            out.append('文件名品名提示「%s」与票面品名「%s」不符'
                       % (hints['item'], got['item']))
    return out


def entry_for(path, root, kind, source_zip=None, temp_path=None):
    rel = path.relative_to(root) if source_zip is None else None
    e = {
        'path': str(path),
        'project_folder': rel.parts[0] if rel and len(rel.parts) > 1 else '',
        'type': kind,
        'invoice_no': None, 'date': None, 'seller': None,
        'item': None, 'total': None,
        'needs_visual': False, 'visual_reason': [],
        'filename_hints': filename_hints(path), 'mismatch': [],
        'source_zip': source_zip, 'temp_path': temp_path,
    }
    return e


def build_ledger(root):
    entries = []
    tmpdirs = []
    budget = {'files': MAX_ZIP_FILES, 'bytes': MAX_ZIP_BYTES}

    def handle(path, kind, source_zip=None, temp_path=None, depth=0, project=None):
        e = entry_for(path, root, kind, source_zip, temp_path)
        if project is not None:
            e['project_folder'] = project
        if kind == 'zip':
            if depth >= MAX_ZIP_DEPTH:
                e['needs_visual'] = True
                e['visual_reason'].append('嵌套zip超深')
            else:
                dest = Path(tempfile.mkdtemp(prefix='inv-zip-'))
                tmpdirs.append(dest)
                try:
                    for name, target in extract_zip(path, dest, budget):
                        sub = target.suffix.lower()
                        sk = ('pdf' if sub == '.pdf' else
                              'image' if sub in IMAGE_EXT else
                              'zip' if sub == '.zip' else 'other')
                        handle(target, sk, source_zip='%s::%s' % (source_zip or path, name),
                               temp_path=str(target), depth=depth + 1, project=e['project_folder'])
                except (zipfile.BadZipFile, OSError, RuntimeError, ValueError) as ex:
                    e['needs_visual'] = True
                    e['visual_reason'].append('zip解压失败:%s' % ex)
        elif kind == 'pdf':
            text = pdf_text(path)
            if not text or not text.strip():
                e['needs_visual'] = True
                e['visual_reason'].append('PDF无文本层或pdftotext失败')
            else:
                got, reasons = parse_invoice(text)
                e.update(got)
                if reasons:
                    e['needs_visual'] = True
                    e['visual_reason'].extend(reasons)
                e['mismatch'] = mismatches(got, e['filename_hints'])
        elif kind == 'image':
            e['needs_visual'] = True
            e['visual_reason'].append('图片发票需目视')
        else:
            e['needs_visual'] = True
            e['visual_reason'].append('未知类型需人工检查')
        entries.append(e)

    for p in scan_folder(root):
        ext = p.suffix.lower()
        kind = ('pdf' if ext == '.pdf' else
                'image' if ext in IMAGE_EXT else
                'zip' if ext == '.zip' else 'other')
        handle(p, kind)
    by_number = {}
    for entry in entries:
        if entry['invoice_no']:
            by_number.setdefault(entry['invoice_no'], []).append(entry)
    duplicates = []
    for number, matches in by_number.items():
        if len(matches) < 2:
            continue
        conflicts = []
        for key in ('date', 'seller', 'total', 'project_folder'):
            values = {e[key] for e in matches if e[key]}
            if key == 'total':
                values = {Decimal(value) for value in values}
            if len(values) > 1:
                conflicts.append(key)
        duplicates.append({'invoice_no': number, 'paths': [e['path'] for e in matches],
                           'conflicting_fields': conflicts})
    summary = {
        'total': len(entries),
        'pdf': sum(e['type'] == 'pdf' for e in entries),
        'image': sum(e['type'] == 'image' for e in entries),
        'zip': sum(e['type'] == 'zip' for e in entries),
        'other': sum(e['type'] == 'other' for e in entries),
        'needs_visual': sum(e['needs_visual'] for e in entries),
        'mismatch': sum(bool(e['mismatch']) for e in entries),
        'batch_duplicate_groups': len(duplicates),
    }
    return {'root': str(root), 'entries': entries, 'batch_duplicates': duplicates, 'summary': summary}, tmpdirs


def main():
    ap = argparse.ArgumentParser(description='只读提取发票票面台账')
    ap.add_argument('source', type=Path, help='单张 PDF、图片、ZIP 或文件夹')
    ap.add_argument('--out', type=Path, default=None)
    args = ap.parse_args()
    source = args.source.expanduser().resolve()
    if not (source.is_file() or source.is_dir()):
        print('路径不存在或不可读取: %s' % args.source, file=sys.stderr)
        return 2
    if args.out and (args.out.exists() or args.out.is_symlink() or not args.out.parent.is_dir()):
        ap.error('台账须使用新文件路径，父目录必须存在，不覆盖任何原件或旧台账')
    ledger, tmpdirs = build_ledger(source)
    ledger['temporary_directories'] = [str(path) for path in tmpdirs]
    blob = json.dumps(ledger, ensure_ascii=False, indent=2)
    if args.out:
        with args.out.open('x', encoding='utf-8') as out:
            out.write(blob + '\n')
        print(json.dumps(ledger['summary'], ensure_ascii=False))
    else:
        print(blob)
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except OSError as exc:
        sys.exit('读写失败: %s' % exc)
