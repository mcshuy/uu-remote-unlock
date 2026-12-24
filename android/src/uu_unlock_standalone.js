import Java from 'frida-java-bridge';

// UU Remote 4.52.0 Android: replace the app's canonical Java privilege
// records with active MEMBERSHIP grants. No server or license state is changed.
const CONFIG = { logCalls: true, heartbeatSeconds: 15 };
let stats = {};
let calls = {};
let ready = false;

function text(v) {
  try { return v === null || v === undefined ? null : String(v); }
  catch (e) { return '<unprintable>'; }
}
function emit(o) {
  try {
    if (o.type !== 'heartbeat') {
      const line = '[uu-agent] ' + JSON.stringify(o);
      console.log(line);
      try { Java.use('android.util.Log').i('UUAGENT', line); } catch (e) {}
    }
  } catch (e) {}
}
function count(tbl, key) { tbl[key] = (tbl[key] || 0) + 1; }

Java.perform(function () {
  // This is a local device-integrity predicate invoked by the login
  // coroutine K8.g. A stock install returns Boolean(false) here; our
  // repackaged Gadget build fails that predicate. Returning Boolean(true)
  // takes the normal-return edge (smali K8.g.invokeSuspend +981 -> :cond_12)
  // instead of the one-second delay and unofficial-client warning.
  // Only branch 6 belongs to this predicate: leave all other coroutine
  // states untouched and always box the result because the declared
  // return type is java.lang.Object.
  try {
    const LoginLambda = Java.use('Aa.t');
    LoginLambda.invokeSuspend.implementation = function (arg) {
      const ret = this.invokeSuspend(arg);
      if (this.a.value === 6) {
        try {
          const description = String(ret);
          if (description === 'false') {
            const replacement = Java.use('java.lang.Boolean').$new(true);
            emit({ type: 'login_guard', original: description,
              replacement: String(replacement) });
            return replacement;
          }
        } catch (e) {
          emit({ type: 'login_guard_error', error: String(e) });
        }
      }
      return ret;
    };
    emit({ type: 'login_guard_installed' });
  } catch (e) {
    emit({ type: 'login_guard_unavailable', error: String(e) });
  }

  try {
    const Manager = Java.use('zb.h');
    const Feature = Java.use('ub.F');
    const Grant = Java.use('ub.s');
    const ArrayList = Java.use('java.util.ArrayList');
    const grantValues = Grant.values();
    let membership = null;
    for (let i = 0; i < grantValues.length; i++) {
      if (String(grantValues[i]) === 'MEMBERSHIP') membership = grantValues[i];
    }
    if (membership === null) throw new Error('MEMBERSHIP enum value not found');

    // Obfuscated data-field names (including `c`) collide with accessor
    // methods, so use java.lang.reflect.Field rather than wrapper properties.
    // The concrete record layouts use fields a..e only. Resolve each by name
    // and cache the Field wrapper, as in the verified v1.1.0 implementation.
    const fieldCache = {};
    function findField(obj, name) {
      const key = obj.getClass().getName() + ':' + name;
      if (Object.prototype.hasOwnProperty.call(fieldCache, key)) return fieldCache[key];
      let field = null;
      let cls = obj.getClass();
      while (field === null && cls !== null) {
        try {
          field = cls.getDeclaredField(name);
          field.setAccessible(true);
        } catch (e) {
          cls = cls.getSuperclass();
        }
      }
      if (field === null) return null;
      fieldCache[key] = field;
      return field;
    }
    function setGrant(obj, grant) {
      const field = findField(obj, 'c');
      if (field === null) throw new Error('grant field c not found on ' + obj.getClass().getName());
      field.set(obj, grant);
    }
    // A free/limited-free record also carries per-feature caps: maxBitrate,
    // fps list, quality list, enabled flags, etc. Merely changing grant leaves
    // those caps intact. Copy every instance field from the normalized
    // MEMBERSHIP template of the same concrete class into the genuine return.
    function normalizeRecord(obj, template) {
      if (obj === null) throw new Error('cannot patch a null privilege record');
      if (template === undefined || template === null) {
        setGrant(obj, membership);
        return;
      }
      // Keep a/b (the original validity period) untouched. Only widen the
      // grant and its feature-specific payload: c=grant, d/e=limits/flags.
      const names = ['c', 'd', 'e'];
      for (let i = 0; i < names.length; i++) {
        const target = findField(obj, names[i]);
        if (target === null) continue;
        const source = findField(template, names[i]);
        if (source !== null) target.set(obj, source.get(template));
      }
    }

    // Raw calls happen before installing hooks, so these are genuine app-built
    // records with the correct concrete subclass for every feature.
    const raw = Manager.$new();
    const templates = {};
    const features = Feature.values();
    for (let i = 0; i < features.length; i++) {
      const f = features[i];
      const name = String(f);
      let r = null;
      // A prior attach can leave the app's cached bucket switched to another
      // grant kind, so probe each kind before falling back to the list API.
      for (let g = 0; g < grantValues.length && r === null; g++) {
        r = raw.j(f, grantValues[g], false);
      }
      if (r === null) {
        const fallback = raw.f(f, false);
        if (fallback !== null && fallback.size() > 0) r = fallback.get(0);
      }
      if (r === null) throw new Error('no canonical privilege template for ' + name);
      setGrant(r, membership);
      templates[name] = r;
    }
    // An arbitrary non-null expiry is unnecessary: both bounds null mean no
    // time restriction. Keep the template's existing enable/list limits.
    const allNames = Object.keys(templates);
    emit({ type: 'inventory', features: allNames,
      templates: allNames.map(k => ({ feature: k, value: text(templates[k]) })) });

    // The UI also gets reactive records from Manager.k(feature, false). Those
    // flows are cached and ultimately hold the records inside the live
    // PrivilegeSnapshot map, so changing only the return value of j()/o()
    // leaves an already-created flow with the original limits. Normalize every
    // record in that map in place, before the manager reads or serves it.
    let snapshotCount = 0;
    let snapshotErrorReported = false;
    let lastSnapshotIdentity = null;
    const noArgs = Java.array('java.lang.Object', []);
    const JInteger = Java.use('java.lang.Integer');
    const JSystem = Java.use('java.lang.System');
    // Keep the reflective Method wrappers. Enumerating getMethods() and
    // re-wrapping Method objects on every collection call retained thousands
    // of JNI global refs and could exhaust ART's 51200-entry table.
    const methodCache = {};
    function findMethod(obj, name, arity) {
      const key = obj.getClass().getName() + ':' + name + ':' + arity;
      if (Object.prototype.hasOwnProperty.call(methodCache, key)) return methodCache[key];
      const methods = obj.getClass().getMethods();
      let found = null;
      for (let i = 0; i < methods.length; i++) {
        if (String(methods[i].getName()) === name && methods[i].getParameterCount() === arity) {
          found = methods[i];
          break;
        }
      }
      if (found === null) {
        throw new Error('method not found: ' + name + '/' + arity + ' on ' + obj.getClass().getName());
      }
      methodCache[key] = found;
      return found;
    }
    function invokeNoArg(obj, name) {
      return findMethod(obj, name, 0).invoke(obj, noArgs);
    }
    function invokeWithArg(obj, name, arg) {
      return findMethod(obj, name, 1).invoke(obj, Java.array('java.lang.Object', [JInteger.valueOf(arg)]));
    }
    function normalizeSnapshot(manager) {
      // JADX renames these due to getter collisions; the runtime fields retain
      // their short names: manager.a is the StateFlow, snapshot.d its map.
      const stateField = findField(manager, 'a');
      if (stateField === null) throw new Error('manager state field a not found');
      const state = stateField.get(manager);
      if (state === null) throw new Error('manager state flow is null');
      // hf.Z exposes Kotlin's getValue(); invoke that exact zero-arg method
      // through reflection (the wrapper's property shortcut is ambiguous).
      let getter = null;
      const stateMethods = state.getClass().getMethods();
      for (let i = 0; i < stateMethods.length; i++) {
        if (String(stateMethods[i].getName()) === 'getValue' &&
            stateMethods[i].getParameterCount() === 0) {
          getter = stateMethods[i];
          break;
        }
      }
      if (getter === null) throw new Error('state getValue method not found');
      const snapshot = getter.invoke(state, noArgs);
      if (snapshot === null || snapshot === undefined) {
        let detail = '';
        try {
          const cls = state.getClass();
          const methods = cls.getMethods();
          const names = [];
          for (let i = 0; i < methods.length; i++) names.push(String(methods[i].getName()));
          detail = ' class=' + cls.getName() + ' keys=' + Object.keys(state).join(',') +
            ' methods=' + names.join(',');
        } catch (inner) {
          detail = ' inspect_error=' + String(inner);
        }
        throw new Error('manager snapshot is null;' + detail);
      }
      const identity = JSystem.identityHashCode(snapshot);
      if (lastSnapshotIdentity === identity) return;
      const mapField = findField(snapshot, 'd');
      if (mapField === null) throw new Error('snapshot map field d not found');
      const map = mapField.get(snapshot);
      if (map === null) throw new Error('snapshot privilege map is null');
      const entries = invokeNoArg(invokeNoArg(map, 'entrySet'), 'iterator');
      let changed = 0;
      let guard = 0;
      while (String(invokeNoArg(entries, 'hasNext')) === 'true') {
        if (++guard > 1000) throw new Error('snapshot iteration guard exceeded');
        const entry = invokeNoArg(entries, 'next');
        const name = String(invokeNoArg(entry, 'getKey'));
        const template = templates[name];
        if (template === undefined) continue;
        const records = invokeNoArg(entry, 'getValue');
        const count = parseInt(String(invokeNoArg(records, 'size')), 10);
        for (let i = 0; i < count; i++) {
          normalizeRecord(invokeWithArg(records, 'get', i), template);
          changed++;
        }
      }
      if (changed > 0 && snapshotCount === 0) {
        emit({ type: 'snapshot_normalized', records: changed,
          version: String(snapshot.toString()).slice(0, 180) });
      }
      snapshotCount += changed;
      lastSnapshotIdentity = identity;
    }
    function tryNormalizeSnapshot(manager) {
      try {
        normalizeSnapshot(manager);
      } catch (e) {
        if (!snapshotErrorReported) {
          snapshotErrorReported = true;
          emit({ type: 'snapshot_normalize_error', error: String(e), stack: e.stack });
        }
      }
    }

    function listFor(name) {
      const l = ArrayList.$new();
      l.add(templates[name]);
      return l;
    }
    function wrapped(name, self, args, original) {
      if (CONFIG.logCalls) count(calls, name);
      try {
        return original();
      } catch (e) {
        emit({ type: 'passthrough_error', method: name, error: String(e) });
        throw e;
      }
    }

    // f(feature, builtin) is used by UI/features that want a list.
    Manager.f.overloads.forEach(function (ov) {
      ov.implementation = function (feature) {
        const name = String(feature);
        if (Object.prototype.hasOwnProperty.call(templates, name)) {
          tryNormalizeSnapshot(this);
          if (CONFIG.logCalls) { count(stats, 'f:' + name); count(calls, 'f'); }
          return listFor(name);
        }
        return wrapped('f', this, arguments, () => ov.apply(this, arguments));
      };
    });

    // j(feature, requestedGrantKind, builtin) is the canonical single-record
    // lookup. Its declared result is the abstract base ub.v. Let the real
    // implementation allocate the correctly typed concrete subclass, then
    // mutate its grant field in place. Returning a template captured on a
    // different invocation/thread makes the bridge reject it as incompatible
    // with ub.v during real UI refreshes (observed only after login).
    Manager.j.overloads.forEach(function (ov) {
      ov.implementation = function (feature) {
        const name = String(feature);
        if (Object.prototype.hasOwnProperty.call(templates, name)) {
          tryNormalizeSnapshot(this);
          if (CONFIG.logCalls) { count(stats, 'j:' + name); count(calls, 'j'); }
          const original = ov.apply(this, arguments);
          if (original !== null) normalizeRecord(original, templates[name]);
          return original;
        }
        return wrapped('j', this, arguments, () => ov.apply(this, arguments));
      };
    });

    // o(feature, builtin) is the legacy lookup. Mutate its genuine return in
    // place so the bridge keeps the original declared return type.
    Manager.o.overloads.forEach(function (ov) {
      ov.implementation = function (feature) {
        const name = String(feature);
        if (Object.prototype.hasOwnProperty.call(templates, name)) {
          tryNormalizeSnapshot(this);
          if (CONFIG.logCalls) { count(stats, 'o:' + name); count(calls, 'o'); }
          const original = ov.apply(this, arguments);
          if (original !== null) normalizeRecord(original, templates[name]);
          return original;
        }
        return wrapped('o', this, arguments, () => ov.apply(this, arguments));
      };
    });

    // k() returns the cached flow value used by reactive UI such as the
    // display-settings bottom sheet. Patch its backing snapshot in place and
    // return the original correctly typed flow.
    Manager.k.overloads.forEach(function (ov) {
      ov.implementation = function (feature) {
        tryNormalizeSnapshot(this);
        if (CONFIG.logCalls) count(calls, 'k');
        return ov.apply(this, arguments);
      };
    });

    tryNormalizeSnapshot(raw);
    ready = true;
    emit({ type: 'ready', version: '1.3.2-standalone', api: 'ub.s.MEMBERSHIP', features: allNames });

    setInterval(function () {
      if (ready) emit({ type: 'heartbeat', stats: stats, calls: calls });
    }, CONFIG.heartbeatSeconds * 1000);
  } catch (e) {
    emit({ type: 'fatal', error: String(e), stack: e.stack });
  }
});
