'use strict';
/*
 * UU Remote video-entitlement hook (universal resolver, no fixed RVAs).
 *
 * In the controller's GameViewer.exe the video rules are logged through a
 * handful of stable log prefixes.  The agent:
 *   1. finds those strings in the mapped image of the running executable;
 *   2. scans executable sections for RIP-relative LEA operands pointing at them;
 *   3. maps each reference to its owning function through the PE .pdata table;
 *   4. hooks those functions and overrides only the local entitlement result.
 *
 * Nothing is written to disk, no network traffic is modified, and no account
 * data is touched.  Closing the controller process or detaching removes all
 * hooks.
 */

(function () {
  var VERSION = '1.0.0';
  var CONFIG = {
    fps: true,
    quality: true,
    customBitrate: true,
    bitrateLimit: true,
    hideUpsell: true,
    heartbeatMs: 15000
  };

  function logEvent(ev, fields) {
    var msg = { ev: ev };
    if (fields) {
      Object.keys(fields).forEach(function (k) { msg[k] = fields[k]; });
    }
    send(msg);
  }

  var stats = {};
  var calls = {};
  function bump(key) { stats[key] = (stats[key] || 0) + 1; }

  function findGameViewerModule() {
    var mods = Process.enumerateModules().filter(function (m) {
      return /(^|[\\/])gameviewer\.exe$/i.test(m.path || m.name || '');
    });
    if (mods.length === 0) return null;
    var main = Process.mainModule;
    if (main) {
      for (var i = 0; i < mods.length; i++) {
        if (mods[i].base.equals(main.base)) return mods[i];
      }
    }
    return mods[0];
  }

  /*
   * Role -> log prefixes.  The "result=" with a trailing NUL identifies the
   * public wrapper which copies the 16-byte decision to its caller.  More
   * specific texts identify the limit clamp and the upsell guide helper.
   * Later variants may be added here without touching any addresses.
   */
  var ANCHORS = [
    {
      role: 'frame_rate',
      kind: 'entitlement',
      feature: 'frame_rate',
      strings: ['screen_refresh_rate_entitlement result=\0']
    },
    {
      role: 'video_quality',
      kind: 'entitlement',
      feature: 'video_quality',
      strings: ['screen_quality_entitlement result=\0']
    },
    {
      role: 'custom_bitrate',
      kind: 'entitlement',
      feature: 'custom_bitrate',
      strings: ['screen_custom_bitrate_entitlement result=\0']
    },
    {
      role: 'bitrate_limit',
      kind: 'limit',
      strings: [
        'screen_custom_bitrate_limit result=limited effective_limit_mbps=',
        'screen_custom_bitrate_limit result=fallback reason=invalid_service_limit',
        'screen_custom_bitrate_limit result=service_limit reason=unlimited_entitlement'
      ]
    },
    {
      role: 'upsell_guide',
      kind: 'guide',
      strings: [
        'screen_custom_bitrate_guide result=hidden membership_grant=',
        'screen_custom_bitrate_guide result=visible badge='
      ]
    }
  ];

  function parsePe(base) {
    if (base.readU16() !== 0x5a4d) throw new Error('not an MZ image');
    var peOff = base.add(0x3c).readU32();
    if (base.add(peOff).readU32() !== 0x00004550) throw new Error('missing PE signature');
    var sectionCount = base.add(peOff + 6).readU16();
    var optSize = base.add(peOff + 20).readU16();
    var opt = peOff + 24;
    if (base.add(opt).readU16() !== 0x20b) throw new Error('not a PE32+ image');
    var imageSize = base.add(opt + 56).readU32();
    var dirs = opt + 112;
    var exceptions = {
      rva: base.add(dirs + 3 * 8).readU32(),
      size: base.add(dirs + 3 * 8 + 4).readU32()
    };
    var sections = [];
    var secTable = opt + optSize;
    for (var i = 0; i < sectionCount; i++) {
      var off = secTable + i * 40;
      var name = '';
      for (var j = 0; j < 8; j++) {
        var ch = base.add(off + j).readU8();
        if (ch === 0) break;
        name += String.fromCharCode(ch);
      }
      var vsize = base.add(off + 8).readU32();
      var rawSize = base.add(off + 16).readU32();
      sections.push({
        name: name,
        rva: base.add(off + 12).readU32(),
        size: vsize || rawSize,
        characteristics: base.add(off + 36).readU32()
      });
    }
    if (exceptions.rva === 0 || exceptions.size < 12) {
      throw new Error('.pdata exception directory is missing');
    }
    return { imageSize: imageSize, exceptions: exceptions, sections: sections };
  }

  function parseFunctions(base, exceptions) {
    var count = Math.floor(exceptions.size / 12);
    var buf = base.add(exceptions.rva).readByteArray(count * 12);
    if (buf === null) throw new Error('cannot read .pdata');
    var dv = new DataView(buf);
    var funcs = [];
    for (var i = 0; i < count; i++) {
      var begin = dv.getUint32(i * 12, true);
      var end = dv.getUint32(i * 12 + 4, true);
      if (begin !== 0 && end > begin) funcs.push({ rva: begin, end: end, size: end - begin });
    }
    funcs.sort(function (a, b) { return a.rva - b.rva; });
    return funcs;
  }

  function functionAt(funcs, rva) {
    var lo = 0, hi = funcs.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      var f = funcs[mid];
      if (rva < f.rva) hi = mid - 1;
      else if (rva >= f.end) lo = mid + 1;
      else return f;
    }
    return null;
  }

  function asciiPattern(text) {
    var out = [];
    for (var i = 0; i < text.length; i++) {
      var h = text.charCodeAt(i).toString(16);
      out.push(h.length < 2 ? '0' + h : h);
    }
    return out.join(' ');
  }

  function findStringRvas(base, sections, text) {
    var pattern = asciiPattern(text);
    var found = [];
    for (var i = 0; i < sections.length; i++) {
      var s = sections[i];
      if (s.characteristics & 0x20000000) continue;         // executable, not a string table
      if (s.size === 0 || s.size > 0x10000000) continue;
      try {
        var matches = Memory.scanSync(base.add(s.rva), s.size, pattern);
        for (var k = 0; k < matches.length; k++) {
          found.push(parseInt(matches[k].address.sub(base).toString(16), 16));
        }
      } catch (e) {
        // A section may be unreadable or not resident; anchors live in .rdata.
      }
    }
    return found;
  }

  function scanRipRelativeLea(base, sections, wanted) {
    var hits = [];
    for (var si = 0; si < sections.length; si++) {
      var s = sections[si];
      if (!(s.characteristics & 0x20000000) || s.size < 8) continue;
      var buf;
      try { buf = base.add(s.rva).readByteArray(s.size); } catch (e) { continue; }
      if (buf === null) continue;
      var bytes = new Uint8Array(buf);
      var dv = new DataView(buf);
      var end = bytes.length - 7;
      for (var i = 0; i <= end; i++) {
        var b0 = bytes[i];
        if ((b0 & 0xf8) !== 0x48 || bytes[i + 1] !== 0x8d) continue; // REX.W + LEA
        if ((bytes[i + 2] & 0xc7) !== 0x05) continue;                 // mod=00, rm=101 (RIP-rel)
        var target = s.rva + i + 7 + dv.getInt32(i + 3, true);
        if (wanted[target]) hits.push({ instructionRva: s.rva + i, targetRva: target });
      }
    }
    return hits;
  }

  function discover(base, mod) {
    var pe = parsePe(base);
    var funcs = parseFunctions(base, pe.exceptions);
    var wanted = {};
    var anchorInfo = {};
    var diagnostics = { peImageSize: pe.imageSize, sections: pe.sections.length, functions: funcs.length, anchors: {} };

    ANCHORS.forEach(function (rule) {
      var all = [];
      var hitStrings = [];
      for (var i = 0; i < rule.strings.length; i++) {
        var text = rule.strings[i];
        var rvas = findStringRvas(base, pe.sections, text);
        if (rvas.length) hitStrings.push(text.replace(/\0/g, '\\0'));
        rvas.forEach(function (rva) {
          if (!wanted[rva]) {
            wanted[rva] = { role: rule.role, anchor: text };
            all.push(rva);
          }
        });
      }
      anchorInfo[rule.role] = { rvas: all, strings: hitStrings };
      diagnostics.anchors[rule.role] = all.map(function (x) { return '0x' + x.toString(16); });
    });

    var hits = scanRipRelativeLea(base, pe.sections, wanted);
    var byRole = {};
    hits.forEach(function (h) {
      var role = wanted[h.targetRva].role;
      var fn = functionAt(funcs, h.instructionRva);
      if (!fn) return;
      if (fn.size < 0x80 || fn.size > 0x4000) return;
      if (!byRole[role]) byRole[role] = [];
      var exists = byRole[role].some(function (c) { return c.rva === fn.rva; });
      if (!exists) {
        byRole[role].push({
          rva: fn.rva,
          size: fn.size,
          refRva: h.instructionRva,
          anchor: wanted[h.targetRva].anchor.replace(/\0/g, '\\0')
        });
      }
    });

    var resolved = {};
    var problems = {};
    ANCHORS.forEach(function (rule) {
      var c = byRole[rule.role] || [];
      if (c.length === 1) {
        resolved[rule.role] = { rva: c[0].rva, size: c[0].size, refRva: c[0].refRva, anchor: c[0].anchor };
      } else if (c.length === 0) {
        var hadAnchor = anchorInfo[rule.role].rvas.length > 0;
        problems[rule.role] = hadAnchor ? 'anchor found but no unique function reference' : 'log anchor not found';
      } else {
        problems[rule.role] = 'ambiguous candidates: ' + c.map(function (x) { return '0x' + x.rva.toString(16); }).join(', ');
      }
    });
    return { resolved: resolved, problems: problems, diagnostics: diagnostics };
  }

  function hookEntitlement(role, info, enabled, outFeature) {
    if (!enabled) return;
    Interceptor.attach(info.address, {
      onEnter: function (args) {
        this.out = args[0];
        calls[outFeature] = (calls[outFeature] || 0) + 1;
      },
      onLeave: function () {
        try {
          if (this.out.isNull()) return;
          if (this.out.readU8() !== 0) {
            bump(role + ':already_allowed');
            return;
          }
          // Decision ABI (16 bytes): int32 allowed, grant_type, engaged, reason.
          var oldGrant = this.out.add(4).readS32();
          var oldEngaged = this.out.add(8).readS32();
          var oldReason = this.out.add(12).readS32();
          this.out.writeS32(1);       // allowed
          this.out.add(4).writeS32(2); // granted by entitlement
          this.out.add(8).writeS32(1); // engaged
          this.out.add(12).writeS32(0);
          bump(role + ':patched');
          logEvent('unlock', {
            feature: outFeature,
            oldGrant: oldGrant,
            oldEngaged: oldEngaged,
            oldReason: oldReason,
            calls: calls[outFeature],
            rva: info.rvaText
          });
        } catch (e) {
          logEvent('error', { feature: outFeature, error: String(e) });
        }
      }
    });
  }

  function hookBitrateLimit(info) {
    Interceptor.attach(info.address, {
      onEnter: function (args) {
        // Win64 ABI: rcx = rule state, edx = requested Mbps, r8d = grant type.
        this.requested = args[1].toInt32();
        this.grantType = args[2].toUInt32();
      },
      onLeave: function (retval) {
        try {
          if (this.requested <= 0) return;
          var oldLimit = retval.toInt32();
          if (oldLimit === this.requested) {
            bump('bitrate_limit:ok');
            return;
          }
          retval.replace(ptr(this.requested));
          bump('bitrate_limit:patched');
          logEvent('unlock', {
            feature: 'bitrate_limit',
            oldLimit: oldLimit,
            newLimit: this.requested,
            requested: this.requested,
            grantType: this.grantType,
            rva: info.rvaText
          });
        } catch (e) {
          logEvent('error', { feature: 'bitrate_limit', error: String(e) });
        }
      }
    });
  }

  function hookGuide(info) {
    Interceptor.attach(info.address, {
      onLeave: function (retval) {
        try {
          var oldValue = retval.toInt32();
          if (oldValue !== 0) {
            retval.replace(ptr(0));
            bump('bitrate_upsell:hidden');
            logEvent('unlock', { feature: 'bitrate_upsell', oldValue: oldValue, rva: info.rvaText });
          } else {
            bump('bitrate_upsell:not_shown');
          }
        } catch (e) {
          logEvent('error', { feature: 'bitrate_upsell', error: String(e) });
        }
      }
    });
  }

  function main() {
    var mod = findGameViewerModule();
    if (!mod) throw new Error('GameViewer.exe is not loaded in this process');
    var result = discover(mod.base, mod);
    var resolvedReport = {};

    ANCHORS.forEach(function (rule) {
      var info = result.resolved[rule.role];
      if (!info) return;
      info.address = mod.base.add(info.rva);
      info.rvaText = '0x' + info.rva.toString(16);
      resolvedReport[rule.role] = {
        rva: info.rvaText,
        size: info.size,
        anchor: info.anchor,
        refRva: '0x' + info.refRva.toString(16)
      };
      if (rule.kind === 'entitlement') {
        var enabled = rule.role === 'frame_rate' ? CONFIG.fps :
          rule.role === 'video_quality' ? CONFIG.quality : CONFIG.customBitrate;
        hookEntitlement(rule.role, info, enabled, rule.feature);
      } else if (rule.kind === 'limit' && CONFIG.bitrateLimit) {
        hookBitrateLimit(info);
      } else if (rule.kind === 'guide' && CONFIG.hideUpsell) {
        hookGuide(info);
      }
    });

    var hooked = Object.keys(resolvedReport);
    if (hooked.length === 0) {
      throw new Error('no video entitlement functions were resolved: ' + JSON.stringify(result.problems));
    }

    logEvent('ready', {
      agentVersion: VERSION,
      module: mod.name,
      path: mod.path,
      pid: Process.id,
      base: mod.base.toString(),
      mode: 'anchor+xref+pdata',
      resolved: resolvedReport,
      problems: result.problems,
      diagnostics: result.diagnostics
    });

    if (CONFIG.heartbeatMs > 0) {
      setInterval(function () {
        logEvent('heartbeat', { stats: stats, calls: calls });
      }, CONFIG.heartbeatMs);
    }
  }

  try {
    main();
  } catch (e) {
    logEvent('fatal', { error: String(e), stack: e && e.stack ? String(e.stack) : '' });
  }
})();
