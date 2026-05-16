#!/usr/bin/env python3
"""
setup_rich_menu.py — สร้างรูป rich menu + upload ไป LINE สำหรับ YP Production

Layout (5 ปุ่ม + admin):
  +----------+----------+----------+----------+----------+
  | งานของฉัน | สร้างงาน | ปิดสมบูรณ์| ลูกค้าOEM| ADMIN   |
  | (cherry) | (cherry) | (cherry) | (cherry) | (dark)   |
  +----------+----------+----------+----------+----------+

ก่อนใช้:
  export LINE_CHANNEL_ACCESS_TOKEN=xxx
  export LIFF_ID_MY_JOBS=...
  export LIFF_ID_CREATE_JOB=...
  export LIFF_ID_FINALIZE=...
  export LIFF_ID_VENDOR_JOBS=...
  export LIFF_ID_OWNER_ADMIN=...
  pip install Pillow requests
  python3 scripts/setup_rich_menu.py

หมายเหตุ: vendor ไม่ใช้ rich menu (vendor มี LIFF deep link เฉพาะ)
แต่ใส่ปุ่ม "ลูกค้า OEM" ไว้ในเมนูทั่วไป — ถ้า staff กดจะเข้าไม่ได้ (permission check)
"""

import os
import sys
import json
import requests
from PIL import Image, ImageDraw, ImageFont

ACCESS_TOKEN = os.environ.get('LINE_CHANNEL_ACCESS_TOKEN', '')
if not ACCESS_TOKEN:
    print('error: set LINE_CHANNEL_ACCESS_TOKEN')
    sys.exit(1)

CANVAS_W, CANVAS_H = 2500, 843

SECTIONS = [
    ('งานของฉัน',  '#c8102e', 'LIFF_ID_MY_JOBS'),
    ('สร้างงาน',   '#c8102e', 'LIFF_ID_CREATE_JOB'),
    ('ปิดสมบูรณ์', '#c8102e', 'LIFF_ID_FINALIZE'),
    ('OEM Tracking', '#c8102e', 'LIFF_ID_OEM_TRACKING'),
    ('ADMIN',      '#374151', 'LIFF_ID_OWNER_ADMIN'),
]

OUTPUT_IMG = '/tmp/yp_production_rich_menu.png'
HEADERS = {'Authorization': f'Bearer {ACCESS_TOKEN}'}


def resolve_liff_ids():
    resolved, missing = [], []
    for label, color, env_key in SECTIONS:
        liff_id = os.environ.get(env_key, '')
        if not liff_id:
            missing.append(env_key)
        resolved.append((label, color, liff_id))
    if missing:
        print('error: missing env vars:')
        for m in missing:
            print(f'  export {m}=<liff_id>')
        sys.exit(1)
    return resolved


def get_font(size):
    candidates = [
        '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
        '/System/Library/Fonts/Thonburi.ttc',
        '/usr/share/fonts/truetype/tlwg/Sarabun-Bold.ttf',
        '/usr/share/fonts/truetype/tlwg/Sarabun.ttf',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        'C:/Windows/Fonts/tahoma.ttf',
    ]
    for path in candidates:
        if os.path.exists(path):
            try: return ImageFont.truetype(path, size)
            except Exception: continue
    return ImageFont.load_default()


def generate_image(sections):
    img = Image.new('RGB', (CANVAS_W, CANVAS_H), '#ffffff')
    draw = ImageDraw.Draw(img)
    section_w = CANVAS_W // len(sections)
    font_label = get_font(80)
    font_brand = get_font(36)

    for i, (label, color, _) in enumerate(sections):
        x = i * section_w
        draw.rectangle([x, 0, x + section_w, CANVAS_H], fill=color)

        bbox = draw.textbbox((0, 0), label, font=font_label)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        draw.text(
            (x + (section_w - tw) // 2, (CANVAS_H - th) // 2 - 20),
            label, fill='white', font=font_label,
        )

        sub = 'YP PRODUCTION'
        bbox2 = draw.textbbox((0, 0), sub, font=font_brand)
        tw2 = bbox2[2] - bbox2[0]
        draw.text(
            (x + (section_w - tw2) // 2, CANVAS_H - 70),
            sub, fill='#ffffff80', font=font_brand,
        )

    img.save(OUTPUT_IMG, 'PNG')
    print(f'  ✓ generated: {OUTPUT_IMG}')


def list_existing():
    r = requests.get('https://api.line.me/v2/bot/richmenu/list', headers=HEADERS)
    r.raise_for_status()
    return r.json().get('richmenus', [])


def delete_existing():
    for rm in list_existing():
        rid = rm['richMenuId']
        requests.delete(f'https://api.line.me/v2/bot/richmenu/{rid}', headers=HEADERS)
        print(f'  ✓ deleted: {rid}')


def create_menu(sections):
    section_w = CANVAS_W // len(sections)
    areas = []
    for i, (_, _, liff_id) in enumerate(sections):
        areas.append({
            'bounds': {'x': i * section_w, 'y': 0, 'width': section_w, 'height': CANVAS_H},
            'action': {'type': 'uri', 'uri': f'https://liff.line.me/{liff_id}'},
        })
    payload = {
        'size': {'width': CANVAS_W, 'height': CANVAS_H},
        'selected': True, 'name': 'YP Production menu', 'chatBarText': 'เมนู',
        'areas': areas,
    }
    r = requests.post(
        'https://api.line.me/v2/bot/richmenu',
        headers={**HEADERS, 'Content-Type': 'application/json'},
        data=json.dumps(payload),
    )
    r.raise_for_status()
    rid = r.json()['richMenuId']
    print(f'  ✓ created: {rid}')
    return rid


def upload_image(rid):
    with open(OUTPUT_IMG, 'rb') as f:
        r = requests.post(
            f'https://api-data.line.me/v2/bot/richmenu/{rid}/content',
            headers={**HEADERS, 'Content-Type': 'image/png'},
            data=f.read(),
        )
    r.raise_for_status()
    print('  ✓ image uploaded')


def set_default(rid):
    r = requests.post(
        f'https://api.line.me/v2/bot/user/all/richmenu/{rid}',
        headers=HEADERS,
    )
    r.raise_for_status()
    print('  ✓ set as default')


def main():
    sections = resolve_liff_ids()
    print('1. delete existing...')
    delete_existing()
    print('2. generate image...')
    generate_image(sections)
    print('3. create rich menu...')
    rid = create_menu(sections)
    print('4. upload image...')
    upload_image(rid)
    print('5. set default...')
    set_default(rid)
    print('done.')


if __name__ == '__main__':
    main()
