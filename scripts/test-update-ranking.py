import importlib.util
from pathlib import Path
import tempfile
import unittest
import shutil
import json
import xml.etree.ElementTree as ET

spec = importlib.util.spec_from_file_location('ranking', Path(__file__).with_name('update-ranking.py'))
ranking = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ranking)


def page(number, total, packages):
    rows = ''.join(
        f'<li class="package_rows_row"><div><a href="/packages/{name}?type=extension" class="package_rows_name">{name}</a></div>'
        f'<span class="package_bits_downloads" title="{downloads:,} downloads last month"><svg></svg>'
        f'<span>{downloads}</span></span></li>'
        for name, downloads in packages)
    # The featured lists above the catalog reuse the download badge and must be ignored.
    featured = ('<ol><li><a href="/packages/pi-goal-x" class="packages_indexName">pi-goal-x</a>'
                '<span class="package_bits_downloads" title="9 downloads last month"></span></li></ol>')
    return (f'{featured}<p class="packages_count" role="status">{total:,} packages</p><ul id="package-list">{rows}</ul>'
            f'<a href="/packages?type=extension&amp;page={number + 1}">More packages</a>')


class RankingTests(unittest.TestCase):
    def test_pagination(self):
        pages = iter([page(1, 3, [('other', 100), ('another', 90)]), page(2, 3, [('pi-goal-x', 80)])])
        self.assertEqual(ranking.collect(lambda _: next(pages))['rank'], 3)

    def test_invalid_catalogs(self):
        for html in ['', page(1, 2, []), page(1, 2, [('pi-goal-x', 1), ('other', 2)]), page(1, 2, [('other', 2), ('other', 1)]), page(1, 1, [('other', 1)]),
                     page(1, 9, [('other', 1)]).split('<a href="/packages?type')[0],
                     page(1, 1, [('pi-goal-x', 1)]).replace('title="1 downloads last month"', '')]:
            with self.subTest(html=html), self.assertRaises(ValueError):
                ranking.collect(lambda _: html)

    def test_requests_each_page_in_turn(self):
        urls = []
        pages = iter([page(1, 2, [('other', 100)]), page(2, 2, [('pi-goal-x', 80)])])
        found = ranking.collect(lambda url: urls.append(url) or next(pages))
        self.assertEqual(urls, [ranking.SOURCE, ranking.SOURCE + '&page=2'])
        self.assertEqual((found['rank'], found['extensions'], found['downloads']), (2, 2, 80))

    def test_changed_count(self):
        pages = iter([page(1, 2, [('other', 100)]), page(2, 3, [('pi-goal-x', 80)])])
        with self.assertRaises(ValueError):
            ranking.collect(lambda _: next(pages))

    def test_render_and_retry(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shutil.copytree(ranking.ROOT / 'assets', root / 'assets', ignore=shutil.ignore_patterns('ranking.json'))
            shutil.copy(ranking.ROOT / 'README.md', root / 'README.md')
            first = ranking.update(root, 'v1.0.0', lambda _: page(1, 3209, [('pi-goal-x', 80)]))
            self.assertEqual(first['rank'], 1)
            snapshots = {p: p.read_bytes() for p in root.rglob('*') if p.is_file()}
            ranking.update(root, 'v1.0.0', lambda _: self.fail('Retry must not fetch'))
            self.assertEqual(snapshots, {p: p.read_bytes() for p in snapshots})
            for theme in ('light', 'dark'):
                svg = ET.parse(root / f'assets/badge-{theme}.svg').getroot()
                self.assertIn('TOP 0.1%', svg.attrib['aria-label'])
                self.assertIn(svg.attrib['aria-label'], (root / 'README.md').read_text())
            ranking.update(root, 'v1.0.1', lambda _: page(1, 3209, [('other', 100), ('pi-goal-x', 80)]))
            data = json.loads((root / 'assets/ranking.json').read_text())
            self.assertEqual(len(data['observations']), 2)
            self.assertEqual(ranking.update(root, 'v1.0.0')['rank'], 1)

    def test_unreadable_page_keeps_the_last_ranking(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shutil.copytree(ranking.ROOT / 'assets', root / 'assets', ignore=shutil.ignore_patterns('ranking.json'))
            shutil.copy(ranking.ROOT / 'README.md', root / 'README.md')
            with self.assertRaises(ValueError):
                ranking.update(root, 'v1.0.0', lambda _: '')
            first = ranking.update(root, 'v1.0.0', lambda _: page(1, 9, [('pi-goal-x', 80)]))
            kept = ranking.update(root, 'v1.0.1', lambda _: '')
            self.assertEqual((kept['rank'], kept['date']), (first['rank'], first['date']))
            data = json.loads((root / 'assets/ranking.json').read_text())
            self.assertEqual([item['release'] for item in data['observations']], ['v1.0.0', 'v1.0.1'])

    def test_missing_badge_does_not_write(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shutil.copytree(ranking.ROOT / 'assets', root / 'assets', ignore=shutil.ignore_patterns('ranking.json'))
            (root / 'README.md').write_text('No badge')
            original = (root / 'assets/badge-light.svg').read_bytes()
            with self.assertRaises(ValueError):
                ranking.update(root, 'v1.0.0', lambda _: page(1, 1, [('pi-goal-x', 1)]))
            self.assertEqual(original, (root / 'assets/badge-light.svg').read_bytes())
            self.assertFalse((root / 'assets/ranking.json').exists())


if __name__ == '__main__':
    unittest.main()
