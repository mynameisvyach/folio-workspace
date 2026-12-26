"""Persistent reminders driven by the native Anki scheduler."""
import json
import shutil
import subprocess
import time
import uuid


class ReviewReminders:
 def __init__(self, workspace):
  self.workspace = workspace
  self.delivery_error = None

 def notify(self, title, body):
  commands = []
  if delivery := shutil.which('notify-send'):
   commands.append([delivery, '--app-name=Folio', '--', title, body])
  if gdbus := shutil.which('gdbus'):
   service = 'org.freedesktop.Notifications'
   commands.append([gdbus, 'call', '--session', '--timeout', '4',
                    '--dest', service, '--object-path', '/org/freedesktop/Notifications',
                    '--method', service + '.Notify', 'Folio', '0', "''",
                    json.dumps(title, ensure_ascii=False), json.dumps(body, ensure_ascii=False),
                    '[]', '{}', '5000'])
  if not commands:
   raise ValueError('Установи libnotify-bin или libglib2.0-bin для системных уведомлений.')
  for command in commands:
   try:
    subprocess.run(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                   timeout=5, check=True)
    return
   except subprocess.TimeoutExpired as error:
    raise ValueError('Служба уведомлений Linux не ответила вовремя.') from error
   except (OSError, subprocess.CalledProcessError):
    continue
  raise ValueError('Служба уведомлений Linux недоступна. Проверь уведомления в сеансе рабочего стола.')

 def refresh(self, include_counts=False):
  ws = self.workspace
  with ws.lock:
   state = ws.get('review-reminders', {'events': [], 'due': [], 'day': None, 'desktop': False})
   ws.core.expire_reviews()
   tree = ws.core.col.sched.deck_due_tree()
   day = ws.core.col.sched.today
   decks = {did: key for key, did in ws.core.mapping['decks'].items()}
   due = []
   created = []
   counts = {}
   previous = set(state['due']) if state['day'] == day else set()
   for deck in tree.children:
    key = decks.get(deck.deck_id)
    count = deck.review_count + deck.learn_count
    if key is None:
     continue
    counts[key] = count
    if count <= 0:
     continue
    due.append(key)
    if key not in previous:
     created.append({'id': uuid.uuid4().hex, 'deck': key, 'name': deck.name,
                     'count': count, 'at': int(time.time()), 'read': False})
   due=sorted(previous|set(due))
   if created or state['due'] != due or state['day'] != day:
    state['events'].extend(created)
    state.update(due=due, day=day)
    ws.put('review-reminders', state)
  if state['desktop'] and created:
   count = sum(event['count'] for event in created)
   try:
    self.notify('Пора повторить карточки', f'К повторению: {count}')
    self.delivery_error=None
   except ValueError as error:
    self.delivery_error=str(error)
  return (state, counts) if include_counts else state

 def action(self, action, payload):
  _, counts = self.refresh(include_counts=True)
  ws = self.workspace
  with ws.lock:
   state = ws.get('review-reminders')
   if action == 'notifications-read':
    state['events']=[e for e in state['events'] if not e['read'] and e['id']!=payload]
    ws.put('review-reminders', state)
   elif action == 'notifications-desktop':
    if payload is True and not state['desktop']:
     self.notify('Folio', 'Системные напоминания включены')
    self.delivery_error=None
    state['desktop'] = payload is True
    ws.put('review-reminders', state)
   return {'events': [{**e, 'count': counts.get(e['deck'], 0), 'filtered': any(s['filtered'] for s in ws.core.sessions.values()) and not counts.get(e['deck'])} for e in reversed(state['events']) if not e['read']],
           'desktop': state['desktop'], 'deliveryError': self.delivery_error, 'available': bool(shutil.which('notify-send') or shutil.which('gdbus'))}

 def run(self):
  while True:
   try:
    self.refresh()
   except Exception:
    # A busy or unavailable collection can be retried on the next tick.
    pass
   time.sleep(45)
