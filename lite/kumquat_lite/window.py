# SPDX-License-Identifier: AGPL-3.0-or-later
"""The window: the page of src/features/window in GTK 3 and WebKitGTK, and the checks of src/features/window/ipc.js.

The page is not trusted: every argument is checked here, and it can only open what this run has written. Api holds those
checks and needs no GTK (and is tested without); GTK is imported only when a window is opened."""

import json
import os
import re
import signal
import sys
import time
from concurrent.futures import ThreadPoolExecutor

from . import __version__
from .cli import backend, target_ids
from .jobs import Queue, make_run

NAME = 'Kumquat Lite'
APP_ID = 'org.kumquat.Lite'
PRGNAME = 'kumquat-lite'                       # WM_CLASS, matched by StartupWMClass of the desktop entry
MAX_FILES = 5000
PACKAGE_DIR = os.path.dirname(os.path.abspath(__file__))
ACTION_FILE = 'nemo/actions/kumquat-lite.nemo_action'

# What to install for a missing converter: engine key -> Debian/Ubuntu packages.
APT = {
    'soffice': 'libreoffice-writer libreoffice-calc libreoffice-impress',
    'ffmpeg': 'ffmpeg',
    'pandoc': 'pandoc',
    'pdf': 'python3-lxml',
    'ocr': 'tesseract-ocr',
    'unlock': 'python3-msoffcrypto-tool',
    'heic': 'libheif-examples',
    'sevenZip': '7zip',
}
NO_OFFICE = ('Without LibreOffice, Office files cannot be made into PDF with their layout kept, older formats (DOC, XLS, PPT) '
             'cannot be read or saved properly, and presentations cannot be converted.')


def texts(engines):
    """The page's words that differ from Kumquat's on KDE."""
    missing = [key for key in APT if not engines.get(key)]
    paragraphs = []
    commands = []
    if missing:
        if 'soffice' in missing:
            paragraphs.append(NO_OFFICE)
        paragraphs.append('Install what is missing with this command in a terminal, then start Kumquat Lite again:')
        packages = ' '.join(APT[key] for key in missing)
        commands.append(f'sudo apt install {packages}')
    return {
        'name': NAME,
        'menu': '“Convert with Kumquat…” is in the right-click menu of Nemo, the file manager. It is installed with the package.',
        'officeBanner': ('LibreOffice is not installed, so some formats are missing for office files. Install it from the '
                         'Software Manager, then start Kumquat Lite again. Details are in Settings.'),
        'help': {'paragraphs': paragraphs, 'commands': commands} if missing else None,
    }


class BadRequest(Exception):
    pass


def bad(what):
    raise BadRequest(f'bad request: {what}')


def is_path(value):
    return isinstance(value, str) and len(value) <= 4096 and '\0' not in value and os.path.isabs(value)


def path_list(value):
    if isinstance(value, list) and len(value) <= MAX_FILES and all(is_path(p) for p in value):
        return value
    bad('paths')


def is_id(value):
    return isinstance(value, str) and re.fullmatch(r'[\w-]{1,64}', value, re.ASCII) is not None


def password_bytes(value):
    """Held as a bytearray so it can be overwritten when it is no longer needed."""
    if not isinstance(value, str) or not value or len(value) > 4096 or '\r' in value or '\n' in value:
        bad('password')
    return bytearray(value.encode('utf-8', 'surrogatepass'))


class Settings:
    def __init__(self, path):
        self.path = path
        try:
            with open(path, encoding='utf-8') as f:
                self.values = json.load(f)
            if not isinstance(self.values, dict):
                self.values = {}
        except (OSError, ValueError):
            self.values = {}

    def get(self, key):
        return self.values.get(key)

    def set(self, key, value):
        self.values[key] = value
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        part = f'{self.path}.{os.getpid()}.tmp'
        with open(part, 'w', encoding='utf-8') as f:
            json.dump(self.values, f)
        os.replace(part, self.path)


class Api:
    """What the page can ask for, apart from the dialogs (which belong to the window).

    opener(path) -> bool and shower(path) open a result; emit(channel, payload) reaches the page."""

    def __init__(self, be, settings, emit, opener, shower, data_dirs=None):
        self.be = be
        self.settings = settings
        self.opener = opener
        self.shower = shower
        self.data_dirs = data_dirs
        self.produced = set()                  # the files and folders this run has written
        self.picked = set()                    # folders the user chose in the dialog this run

        def on_job(event):
            if event['state'] == 'done':
                self.produced.update(event['outputs'])
            emit('job', event)

        self.queue = Queue(make_run(be), on_job=on_job, is_video=lambda job: be.group_of(be.ext_of(job.path)) == 'video')

    def saved_dir(self):
        folder = self.settings.get('outDir')
        return folder if is_path(folder) else None

    def _targets(self, paths):
        if not paths:
            return []
        out = []
        for t in self.be.targets_for(paths):
            if isinstance(t, str):
                out.append({'ext': t, 'label': t.upper(), 'sub': ''})
            else:
                out.append({'ext': t['ext'], 'label': t['label'], 'sub': t['sub']})
        return out

    def describe(self, paths):
        files = []
        for path in path_list(paths):
            is_file = os.path.isfile(path)
            if not is_file and not os.path.isdir(path):
                continue
            try:
                size = os.path.getsize(path) if is_file else None
            except OSError:
                continue
            ext = self.be.ext_of(path)
            locked = None
            if is_file:
                try:
                    locked = self.be.probe_locked(path)
                except Exception as e:          # an unreadable file is listed; converting it says why
                    print(f'kumquat-lite: cannot look into {path!r}: {e}', file=sys.stderr)
            files.append({'path': path, 'name': os.path.basename(path), 'size': size, 'ext': ext,
                          'group': self.be.group_of(ext), 'locked': locked})
        found = [f['path'] for f in files]
        common = self._targets(found)
        reason = self.be.explain_no_targets(found) if found and not common else None
        return {'files': files, 'targets': common, 'reason': reason}

    def targetsFor(self, paths):
        return self._targets([p for p in path_list(paths) if os.path.exists(p)])

    def convert(self, request):
        if not isinstance(request, dict):
            bad('items')
        items = request.get('items')
        out_dir = request.get('outDir')
        if not isinstance(items, list) or not items or len(items) > MAX_FILES:
            bad('items')
        if out_dir is not None and out_dir != self.saved_dir():
            bad('folder')
        # everything is checked before anything starts
        jobs = []
        for item in items:
            if not isinstance(item, dict) or not is_id(item.get('id')) or not is_path(item.get('path')) or not isinstance(item.get('to'), str):
                bad('item')
            path, to = item['path'], item['to']
            if os.path.exists(path) and to not in target_ids(self.be.targets_for([path])):
                bad('format')
            password = password_bytes(item['password']) if item.get('password') else None
            jobs.append((item['id'], path, to, password))
        for job_id, path, to, password in jobs:
            self.queue.add(job_id, path, to, out_dir=out_dir, password=password)

    def cancel(self, job_id):
        if not is_id(job_id):
            bad('id')
        self.queue.cancel(job_id)

    def cancelAll(self):
        self.queue.cancel_all()

    def add_picked(self, folder):
        self.picked.add(folder)

    def setOutDir(self, folder):
        if folder is not None and not (isinstance(folder, str) and (folder in self.picked or folder == self.saved_dir())):
            bad('folder')
        self.settings.set('outDir', folder)

    def _written(self, path):
        return isinstance(path, str) and path in self.produced and os.path.exists(path)

    # Both answer whether the file was still there.
    def openFile(self, path):
        return self._written(path) and bool(self.opener(path))

    def showInFolder(self, path):
        if not self._written(path):
            return False
        self.shower(path)
        return True

    def menu_installed(self):
        dirs = self.data_dirs or (os.environ.get('XDG_DATA_DIRS') or '/usr/local/share:/usr/share').split(':')
        return any(os.path.isfile(os.path.join(d, ACTION_FILE)) for d in [*dirs, '/usr/share'] if os.path.isabs(d))

    def getState(self):
        engines = self.be.detect()             # every time, so that a converter installed while running is found
        installed = self.menu_installed()
        # menuFromPackage: the page states where the entry is instead of offering a switch (there is none in Lite)
        return {'engines': engines, 'menuInstalled': installed, 'menuFromPackage': True, 'outDir': self.saved_dir(),
                'version': __version__, 'texts': texts(engines)}

    def setMenuInstalled(self, on):
        if not isinstance(on, bool):
            bad('menu')
        bad('the menu comes with the package')


# Calls that change the queue share one thread, so a cancel never overtakes the convert before it.
QUEUE_CALLS = {'convert', 'cancel', 'cancelAll'}
LOOK_CALLS = {'describe', 'targetsFor', 'getState', 'setOutDir', 'openFile', 'showInFolder', 'setMenuInstalled'}
DIALOGS = {
    'pickFiles': ('Choose files', False, True),
    'pickFolder': ('Choose a folder', True, True),
    'pickOutputDir': ('Save converted files in', True, False),
}


def page_files(package_dir=PACKAGE_DIR):
    """URI path -> (file, MIME type) for the only files the page may load, from the installed package or the source tree.

    In the package the scripts are stored as *.script: mail services block archives that hold .js files."""
    installed = os.path.join(os.path.dirname(package_dir), 'page')
    if os.path.isdir(installed):
        ui, icon = installed, os.path.join(installed, 'icon.svg')
        script = os.path.join(installed, 'app.script')
        bridge = os.path.join(installed, 'bridge.script')
    else:
        root = os.path.dirname(os.path.dirname(package_dir))
        ui, icon = os.path.join(root, 'src', 'features', 'window', 'ui'), os.path.join(root, 'assets', 'icon.svg')
        script = os.path.join(ui, 'app.js')
        bridge = os.path.join(root, 'lite', 'bridge.js')
    base = '/src/features/window/ui/'
    routes = {
        base + 'index.html': (os.path.join(ui, 'index.html'), 'text/html'),
        base + 'app.css': (os.path.join(ui, 'app.css'), 'text/css'),
        base + 'app.js': (script, 'text/javascript'),
        '/assets/icon.svg': (icon, 'image/svg+xml'),
    }
    return routes, bridge


PAGE_URI = 'kumquat://app/src/features/window/ui/index.html'


def wants_dark(theme_name, color_scheme, prefer_dark):
    """color_scheme: 'prefer-dark', 'prefer-light' or anything else (no choice)."""
    if color_scheme == 'prefer-dark':
        return True
    if color_scheme == 'prefer-light':
        return False
    # Mint-Y-Dark-Aqua, Adwaita-dark, Adwaita:dark. "Darker" themes keep light windows.
    return bool(prefer_dark or re.search(r'[-:]dark($|-)', theme_name or '', re.IGNORECASE))


def paths_from_uris(uris, gio):
    """The local paths of a text/uri-list (percent-decoded by GIO); what has no local path is left out."""
    paths = []
    for uri in uris:
        path = gio.File.new_for_uri(uri).get_path()
        if path:
            paths.append(path)
    return paths[:MAX_FILES]


def run(args):
    """Opens the window, or hands the files to the one that is open. Returns the exit status."""
    import gi
    gi.require_version('Gtk', '3.0')
    gi.require_version('Gdk', '3.0')
    gi.require_version('WebKit2', '4.1')
    from gi.repository import Gdk, Gio, GLib, Gtk, WebKit2

    GLib.set_prgname(PRGNAME)
    GLib.set_application_name(NAME)

    class App(Gtk.Application):
        def __init__(self):
            super().__init__(application_id=APP_ID, flags=Gio.ApplicationFlags.HANDLES_COMMAND_LINE)
            self.window = None
            self.view = None
            self.api = None
            self.ready = False                    # the page has loaded and listens
            self.waiting = []                     # files that arrived before the page was ready
            self.quitting = False
            self.asking = None
            self.dialogs = set()
            self.watched = []
            self.look = ThreadPoolExecutor(max_workers=1)
            self.jobs = ThreadPoolExecutor(max_workers=1)

        # ---- start, and a second start ----

        def do_command_line(self, command_line):
            from .cli import parse_args
            given = parse_args(command_line.get_arguments()[1:], command_line.get_cwd() or '/')
            if self.window is None:
                self.open_window()
            else:
                self.window.present()
            if given.command == 'window':
                self.add_files(given.files, given.to)
            return 0

        def add_files(self, files, to=None):
            if not files:
                return
            batch = {'paths': files[:MAX_FILES], 'to': to}
            if self.ready:
                self.send('files:add', batch)
            else:
                self.waiting.append(batch)

        # ---- the page ----

        def js(self, code):
            if self.view is not None:
                self.view.run_javascript(code, None, None, None)

        def send(self, channel, payload):
            self.js(f'window.__kumquat && window.__kumquat.emit({json.dumps(channel)}, {json.dumps(payload)})')

        def reply(self, call_id, ok, value):
            self.js(f'window.__kumquat.reply({int(call_id)}, {json.dumps(ok)}, {json.dumps(value)})')

        def emit_from_thread(self, channel, payload):
            GLib.idle_add(lambda: self.send(channel, payload) and False, priority=GLib.PRIORITY_DEFAULT)

        def on_message(self, _manager, result):
            try:
                message = json.loads(result.get_js_value().to_string())
                method = message['method']
                if method == 'ready':
                    self.ready = True
                    for batch in self.waiting:
                        self.send('files:add', batch)
                    self.waiting.clear()
                    return
                if method == 'close':
                    self.window.close()
                    return
                call_id, args = int(message['id']), message.get('args') or []
            except (ValueError, KeyError, TypeError) as e:
                print(f'kumquat-lite: bad message from the page: {e}', file=sys.stderr)
                return
            if method in DIALOGS:
                self.choose(call_id, method)
            elif method in QUEUE_CALLS or method in LOOK_CALLS:
                pool = self.jobs if method in QUEUE_CALLS else self.look
                pool.submit(self.call, call_id, method, args)
            else:
                self.reply(call_id, False, 'bad request: method')

        def call(self, call_id, method, args):
            try:
                if method == 'openFile' or method == 'showInFolder':
                    # opening belongs to the main loop
                    GLib.idle_add(self.call_here, call_id, method, args)
                    return
                ok, value = True, getattr(self.api, method)(*args)
            except BadRequest as e:
                ok, value = False, str(e)
            except Exception as e:
                print(f'kumquat-lite: {method} failed: {e!r}', file=sys.stderr)
                ok, value = False, str(e)
            GLib.idle_add(lambda: self.reply(call_id, ok, value) and False, priority=GLib.PRIORITY_DEFAULT)

        def call_here(self, call_id, method, args):
            try:
                self.reply(call_id, True, getattr(self.api, method)(*args))
            except Exception as e:
                self.reply(call_id, False, str(e))
            return False

        def choose(self, call_id, method):
            title, folders, several = DIALOGS[method]
            action = Gtk.FileChooserAction.SELECT_FOLDER if folders else Gtk.FileChooserAction.OPEN
            dialog = Gtk.FileChooserNative.new(title, self.window, action, None, None)
            dialog.set_select_multiple(several)
            dialog.set_modal(True)
            dialog.set_local_only(True)

            def done(_dialog, response):
                chosen = dialog.get_filenames() if response == Gtk.ResponseType.ACCEPT else []
                self.dialogs.discard(dialog)
                dialog.destroy()
                if method == 'pickOutputDir':
                    folder = chosen[0] if chosen else None
                    if folder:
                        self.api.add_picked(folder)
                    self.reply(call_id, True, folder)
                else:
                    self.reply(call_id, True, chosen)

            dialog.connect('response', done)
            self.dialogs.add(dialog)
            dialog.show()

        # ---- results ----

        def open_path(self, path):
            try:
                context = self.window.get_display().get_app_launch_context()
                return Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(path).get_uri(), context)
            except GLib.Error as e:
                print(f'kumquat-lite: cannot open {path!r}: {e.message}', file=sys.stderr)
                return False

        def show_path(self, path):
            def done(bus, result):
                try:
                    bus.call_finish(result)
                except GLib.Error:
                    self.open_path(os.path.dirname(path))

            try:
                bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
                uris = GLib.Variant('(ass)', ([Gio.File.new_for_path(path).get_uri()], ''))
                bus.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1',
                         'ShowItems', uris, None, Gio.DBusCallFlags.NONE, -1, None, done)
            except GLib.Error:
                self.open_path(os.path.dirname(path))

        # ---- the window ----

        def open_window(self):
            config = os.path.join(GLib.get_user_config_dir(), 'kumquat-lite', 'settings.json')
            self.api = Api(backend(), Settings(config), self.emit_from_thread, self.open_path, self.show_path)

            routes, bridge = page_files()
            context = WebKit2.WebContext.new_ephemeral()
            context.set_spell_checking_enabled(False)
            # Nothing may leave the machine: every http(s) or ftp request would go to a proxy that is not there.
            context.get_website_data_manager().set_network_proxy_settings(
                WebKit2.NetworkProxyMode.CUSTOM, WebKit2.NetworkProxySettings.new('http://127.0.0.1:9', None))

            def serve(request):
                uri = request.get_uri()
                path = uri[len('kumquat://app'):] if uri.startswith('kumquat://app/') else None
                if path not in routes:
                    request.finish_error(GLib.Error('not part of Kumquat'))
                    return
                file, mime = routes[path]
                with open(file, 'rb') as f:
                    data = f.read()
                request.finish(Gio.MemoryInputStream.new_from_bytes(GLib.Bytes.new(data)), len(data), mime)

            context.register_uri_scheme('kumquat', serve)
            context.get_security_manager().register_uri_scheme_as_secure('kumquat')

            manager = WebKit2.UserContentManager()
            with open(bridge, encoding='utf-8') as f:
                manager.add_script(WebKit2.UserScript.new(
                    f.read(), WebKit2.UserContentInjectedFrames.TOP_FRAME, WebKit2.UserScriptInjectionTime.START, None, None))
            manager.connect('script-message-received::kumquat', self.on_message)
            manager.register_script_message_handler('kumquat')

            self.view = view = WebKit2.WebView(web_context=context, user_content_manager=manager)
            settings = view.get_settings()
            for key, value in (('enable-dns-prefetching', False), ('enable-webgl', False),
                               ('enable-webaudio', False), ('enable-media-stream', False), ('enable-html5-database', False),
                               ('enable-html5-local-storage', False), ('enable-page-cache', False),
                               ('enable-back-forward-navigation-gestures', False),
                               ('javascript-can-open-windows-automatically', False), ('enable-developer-extras', False)):
                if settings.find_property(key):
                    settings.set_property(key, value)

            def policy(_view, decision, kind):
                if kind == WebKit2.PolicyDecisionType.RESPONSE:
                    return False
                uri = decision.get_navigation_action().get_request().get_uri()
                if kind == WebKit2.PolicyDecisionType.NAVIGATION_ACTION and uri == PAGE_URI:
                    return False
                decision.ignore()
                return True

            view.connect('decide-policy', policy)
            view.connect('permission-request', lambda _v, request: request.deny() or True)
            view.connect('context-menu', lambda *_: True)
            view.connect('create', lambda *_: None)

            def crashed(*_):
                self.ready = False
                view.load_uri(PAGE_URI)

            view.connect('web-process-terminated', crashed)

            self.window = window = Gtk.ApplicationWindow(application=self, title=NAME)
            window.set_default_size(900, 660)
            window.set_size_request(480, 420)
            window.set_icon_name('kumquat-lite')
            window.add(view)
            window.connect('delete-event', self.on_close)
            self.take_drops(window, view)
            self.follow_theme()
            view.load_uri(PAGE_URI)
            window.show_all()
            view.grab_focus()

        # ---- files dropped from Nemo and others ----

        def take_drops(self, window, view):
            # WebKitGTK would swallow the drop and tell the page no paths, so the window takes it instead.
            view.drag_dest_unset()
            window.drag_dest_set(0, [], Gdk.DragAction.COPY)
            window.drag_dest_add_uri_targets()
            uri_list = Gdk.Atom.intern('text/uri-list', False)

            def motion(_w, context, _x, _y, when):
                if uri_list not in context.list_targets():
                    return False
                Gdk.drag_status(context, Gdk.DragAction.COPY, when)
                self.js('window.__kumquat && window.__kumquat.hover(true)')
                return True

            def leave(*_):
                self.js('window.__kumquat && window.__kumquat.hover(false)')

            def drop(widget, context, _x, _y, when):
                if uri_list not in context.list_targets():
                    return False
                widget.drag_get_data(context, uri_list, when)
                return True

            def received(_w, context, _x, _y, data, _info, when):
                uris = data.get_uris()
                paths = paths_from_uris(uris, Gio)
                Gtk.drag_finish(context, bool(paths), False, when)
                if paths:
                    self.add_files(paths)
                elif uris:
                    self.js('notice("Only files on this computer can be added.")')

            window.connect('drag-motion', motion)
            window.connect('drag-leave', leave)
            window.connect('drag-drop', drop)
            window.connect('drag-data-received', received)

        # ---- light and dark ----

        def follow_theme(self):
            """WebKitGTK picks prefers-color-scheme from GTK's settings, which do not know Cinnamon's theme names."""
            gtk = Gtk.Settings.get_default()
            own_preference = gtk.get_property('gtk-application-prefer-dark-theme')
            source = Gio.SettingsSchemaSource.get_default()
            found = {}
            for schema, key in (('org.x.apps.portal', 'color-scheme'), ('org.gnome.desktop.interface', 'color-scheme'),
                                ('org.cinnamon.desktop.interface', 'gtk-theme')):
                info = source.lookup(schema, True) if source else None
                if info and info.has_key(key):
                    found[schema] = (Gio.Settings.new(schema), key)

            def value(schema):
                if schema not in found:
                    return ''
                settings, key = found[schema]
                return settings.get_string(key)

            def apply(*_):
                cinnamon = os.environ.get('XDG_CURRENT_DESKTOP', '').upper().endswith('CINNAMON')
                scheme = value('org.x.apps.portal')
                if scheme not in ('prefer-dark', 'prefer-light') and not cinnamon:
                    scheme = value('org.gnome.desktop.interface')
                theme = os.environ.get('GTK_THEME') or (cinnamon and value('org.cinnamon.desktop.interface')) \
                    or gtk.get_property('gtk-theme-name')
                dark = wants_dark(theme, scheme, own_preference)
                gtk.set_property('gtk-application-prefer-dark-theme', dark)
                colour = Gdk.RGBA()
                colour.parse('#202326' if dark else '#eff0f1')
                self.view.set_background_color(colour)

            for settings, key in found.values():
                settings.connect(f'changed::{key}', apply)
                settings.get_string(key)          # GSettings reports changes only of keys that have been read
                self.watched.append(settings)
            gtk.connect('notify::gtk-theme-name', apply)
            apply()

        # ---- closing ----

        def on_close(self, *_):
            if self.quitting or not self.api.queue.busy():
                return False
            if self.asking:
                self.asking.present()
                return True
            dialog = Gtk.MessageDialog(transient_for=self.window, modal=True, message_type=Gtk.MessageType.QUESTION,
                                       buttons=Gtk.ButtonsType.NONE, text='Stop converting and quit?',
                                       secondary_text='Unfinished files are removed. Finished files are kept.')
            dialog.add_button('Keep converting', Gtk.ResponseType.CANCEL)
            dialog.add_button('Stop and quit', Gtk.ResponseType.ACCEPT)
            dialog.set_default_response(Gtk.ResponseType.CANCEL)

            def answer(_dialog, response):
                self.asking = None
                dialog.destroy()
                if response == Gtk.ResponseType.ACCEPT:
                    self.stop_and_quit()

            dialog.connect('response', answer)
            self.asking = dialog
            dialog.show()
            return True

        def stop_and_quit(self):
            self.quitting = True
            if self.api is None:
                self.quit()
                return False
            self.api.queue.cancel_all()
            deadline = time.monotonic() + 10

            def check():
                if self.api.queue.busy() and time.monotonic() < deadline:
                    return True
                self.quit()
                return False

            GLib.timeout_add(50, check)
            return False

    app = App()
    # a logout or Ctrl+C: stop without asking, so partial files are removed
    for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        GLib.unix_signal_add(GLib.PRIORITY_HIGH, number, app.stop_and_quit)
    resolved = ['kumquat-lite', *([f'--to={args.to}'] if args.to else []), '--', *args.files]
    return app.run(resolved)
