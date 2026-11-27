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
CONNECTORS = ['بص يا صاحبي،', 'واللي بعده،', 'وآخر حاجة،']

def build_segments(t, rank=0):
    hook = f"{t['title']}.. ده تريند {ORDINALS[min(rank,4)]} في مصر النهارده، واسمع الحكاية!"
    segs = [{'role': 'hook', 'text': hook, 'q': t['title']}]
    for j, n in enumerate(t['news'][:3]):
        core = re.split(r'\s[|،-]\s', n['title'])[0].strip()
        core = re.sub(r'&quot;', '"', core)
        if len(core) > 90:
            core = core[:87] + '...'
        segs.append({'role': 'news', 'text': CONNECTORS[j] + ' ' + core,
                     'q': core[:60]})
    segs.append({'role': 'outro',
                 'text': 'واعمل متابعة عشان أجيبلك الترندات أول بأول.', 'q': None})
    return segs

def build_script(t, rank=0):
    return ' '.join(s['text'] for s in build_segments(t, rank))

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

def commons_image(query, out_path):
    try:
        j = json.loads(fetch('https://commons.wikimedia.org/w/api.php?action=query'
                             '&list=search&srnamespace=6&srlimit=5&format=json&srsearch=' +
                             urllib.parse.quote(query)))
        for hit in j.get('query', {}).get('search', []):
            title = hit['title']
            if not title.lower().endswith(('.jpg', '.jpeg', '.png')):
                continue
            ii = json.loads(fetch('https://commons.wikimedia.org/w/api.php?action=query'
                                  '&prop=imageinfo&iiprop=url&format=json&titles=' +
                                  urllib.parse.quote(title)))
            pages = ii.get('query', {}).get('pages', {})
            for p in pages.values():
                url = p.get('imageinfo', [{}])[0].get('url')
                if not url:
                    continue
                try:
                    data = fetch(url, binary=True)
                    if len(data) > 15000:
                        with open(out_path, 'wb') as f:
                            f.write(data)
                        return {'src': url, 'license': 'commons', 'creator': ''}
                except Exception:
                    continue
    except Exception:
        pass
    return None

STOP = set('في من على إلى عن أن إن كان هذا هذه ذلك الذي التي ده دي وما ولا بعد قبل عشان لما كل مش مع النهارده بكره دلوقتي بس ليه ايه هو هي احنا انت انا يا و ثم او أو لو قد لقد'.split())

def gen_meta(t, script):
    title = t['title'] + ' 🔥 تريند مصر'
    words = [w for w in script.split() if len(w) > 2 and w not in STOP]
    tags = []
    for w in words:
        clean = re.sub(r'[^\u0621-\u064Aa-zA-Z0-9]', '', w)
        if len(clean) > 3 and clean not in tags:
            tags.append(clean)
        if len(tags) >= 6:
            break
    hash_ = ' '.join('#' + x for x in tags) + ' #ترند #ريلز #اكسبلور #مصر'
    return '📌 ' + title + '\n\n' + hash_

def main():
    kits = trends()
    if not kits:
        print('no trends fetched'); sys.exit(1)
    os.makedirs(os.path.join(ROOT, 'trends'), exist_ok=True)
    os.makedirs(os.path.join(ROOT, 'tts'), exist_ok=True)
    result = {'generated_at': datetime.now(timezone.utc).isoformat(), 'kits': []}
    for old in os.listdir(os.path.join(ROOT, 'trends')):
        os.remove(os.path.join(ROOT, 'trends', old))
    for old in os.listdir(os.path.join(ROOT, 'tts')):
        if old.startswith('trend-'):
            os.remove(os.path.join(ROOT, 'tts', old))
    for i, t in enumerate(kits):
        segs = build_segments(t, i)
        script = ' '.join(s['text'] for s in segs)
        mp3_rel = f'tts/trend-{i}.mp3'
        vo_ok = tts(script, os.path.join(ROOT, mp3_rel))
        images, credits = [], []
        fetched = 0
        for j, s in enumerate(segs):
            s['image'] = None
            if not s['q'] or fetched >= 3:
                continue
            img_rel = f'trends/trend-{i}-seg{j}.jpg'
            meta = openverse_image(s['q'], os.path.join(ROOT, img_rel)) or                    commons_image(s['q'], os.path.join(ROOT, img_rel))
            if meta:
                s['image'] = img_rel
                images.append(img_rel); credits.append(meta); fetched += 1
        result['kits'].append({
            'id': i, 'title': t['title'], 'traffic': t['traffic'],
            'headlines': [n['title'] for n in t['news'][:3]],
            'script': script, 'segments': segs,
            'meta': gen_meta(t, script),
            'voiceover': mp3_rel if vo_ok else None,
            'images': images, 'credits': credits,
        })
        print(f"kit {i}: {t['title']} vo={vo_ok} imgs={len(images)}")
    with open(os.path.join(ROOT, 'trends.json'), 'w', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print('trends.json written')

if __name__ == '__main__':
    main()
