#!/usr/bin/env python3
"""Trends worker: fetch Google Trends (Egypt) RSS, build reel kits
(script + AI voiceover + CC images) and commit them into the repo.
Free sources only: Google Trends RSS, Openverse (CC), edge-tts."""
import json, os, re, subprocess, sys, time, html
import urllib.request, xml.etree.ElementTree as ET
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HT = '{https://trends.google.com/trending/rss}'
UA = {'User-Agent': 'reels-studio-trends/1.0 (github actions)'}
MAX_KITS = 5

def fetch(url, binary=False):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read()
    return data if binary else data.decode('utf-8', 'replace')

def trends():
    xml = fetch('https://trends.google.com/trending/rss?geo=EG')
    root = ET.fromstring(xml)
    out = []
    for item in root.iter('item'):
        title = (item.findtext('title') or '').strip()
        traffic = (item.findtext(f'{HT}approx_traffic') or '').strip()
        news = []
        for n in item.iter(f'{HT}news_item'):
            t = (n.findtext(f'{HT}news_item_title') or '').strip()
            u = (n.findtext(f'{HT}news_item_url') or '').strip()
            if t:
                news.append({'title': html.unescape(t), 'url': u})
        if title:
            out.append({'title': html.unescape(title), 'traffic': traffic, 'news': news[:4]})
        if len(out) >= MAX_KITS:
            break
    return out

ORDINALS = ['الأول', 'التاني', 'التالت', 'الرابع', 'الخامس']

def build_script(t, rank=0):
    hook = f"{t['title']}.. تريند {ORDINALS[min(rank,4)]} في مصر النهارده!"
    lines = [hook]
    for n in t['news'][:3]:
        # keep only the headline core, strip source suffix after | or -
        core = re.split(r'\s[|،-]\s', n['title'])[0].strip()
        core = re.sub(r'&quot;', '"', core)
        if len(core) > 90:
            core = core[:87] + '...'
        lines.append(core)
    lines.append('تابعنا عشان توصلك كل الترندات أول بأول.')
    return ' '.join(lines)

def tts(text, out_path, voice='ar-EG-ShakirNeural'):
    if os.path.exists(out_path) and os.path.getsize(out_path) > 1000:
        return True
    for attempt in range(3):
        r = subprocess.run(['python3', '-m', 'edge_tts', '--voice', voice,
                            '--text', text, '--write-media', out_path])
        if r.returncode == 0 and os.path.exists(out_path) and os.path.getsize(out_path) > 1000:
            return True
        time.sleep(3)
    return False

def openverse_image(query, out_path):
    try:
        j = json.loads(fetch('https://api.openverse.org/v1/images/?q=' +
                             urllib.parse.quote(query) + '&page_size=5&license_type=all'))
        for it in j.get('results', []):
            url = it.get('url') or ''
            if not url.lower().endswith(('.jpg', '.jpeg', '.png')):
                continue
            try:
                data = fetch(url, binary=True)
                if len(data) > 15000:
                    with open(out_path, 'wb') as f:
                        f.write(data)
                    return {'src': url, 'license': it.get('license', 'cc'),
                            'creator': it.get('creator', '')}
            except Exception:
                continue
    except Exception:
        pass
    return None

def main():
    kits = trends()
    if not kits:
        print('no trends fetched'); sys.exit(1)
    os.makedirs(os.path.join(ROOT, 'trends'), exist_ok=True)
    os.makedirs(os.path.join(ROOT, 'tts'), exist_ok=True)
    result = {'generated_at': datetime.now(timezone.utc).isoformat(), 'kits': []}
    for old in os.listdir(os.path.join(ROOT, 'tts')):
        if old.startswith('trend-'):
            os.remove(os.path.join(ROOT, 'tts', old))
    for i, t in enumerate(kits):
        script = build_script(t, i)
        mp3_rel = f'tts/trend-{i}.mp3'
        vo_ok = tts(script, os.path.join(ROOT, mp3_rel))
        images, credits = [], []
        for j, q in enumerate([t['title'], t['title'] + ' مصر']):
            img_rel = f'trends/trend-{i}-{j}.jpg'
            meta = openverse_image(q, os.path.join(ROOT, img_rel))
            if meta:
                images.append(img_rel); credits.append(meta)
                break
        result['kits'].append({
            'id': i, 'title': t['title'], 'traffic': t['traffic'],
            'headlines': [n['title'] for n in t['news'][:3]],
            'script': script,
            'voiceover': mp3_rel if vo_ok else None,
            'images': images, 'credits': credits,
        })
        print(f"kit {i}: {t['title']} vo={vo_ok} imgs={len(images)}")
    with open(os.path.join(ROOT, 'trends.json'), 'w', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print('trends.json written')

if __name__ == '__main__':
    main()
