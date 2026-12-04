(function (global) {
  const CHANNEL_NAME = 'labkom_realtime_sync';
  const STORAGE_BOOKINGS_KEY = 'labkom_saved_bookings';
  const STORAGE_USER_NOTIFS_KEY = 'labkom_user_notifications';
  const STORAGE_ADMIN_LOGS_KEY = 'labkom_admin_activity_logs';

  const ROOM_NAMES = {
    '1': 'Lab Komputer 1',
    '2': 'Lab Komputer 2'
  };

  const channel = ('BroadcastChannel' in window)
    ? new BroadcastChannel(CHANNEL_NAME)
    : null;

  function getActiveSessionUser() {
    try {
      const rawSession = localStorage.getItem('labkom_session') || localStorage.getItem('user');
      if (!rawSession) return null;
      const parsed = JSON.parse(rawSession);
      return parsed.user ? parsed.user : parsed;
    } catch (_) {
      return null;
    }
  }

  function normalizeStatus(raw) {
    const s = String(raw || 'pending').toLowerCase();
    if (s === 'approved' || s === 'disetujui' || s === 'completed' || s === 'selesai') return 'approved';
    if (s === 'rejected' || s === 'ditolak' || s === 'cancelled' || s === 'dibatalkan') return 'rejected';
    return 'pending';
  }

  function formatShortDate(isoDate) {
    if (!isoDate) return '-';
    const parts = String(isoDate).slice(0, 10).split('-').map(Number);
    if (parts.length !== 3) return isoDate;
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    }).format(dt);
  }

  function formatTimeRange(start, end) {
    const s = String(start || '08:00').slice(0, 5).replace(':', '.');
    const e = String(end || '10:00').slice(0, 5).replace(':', '.');
    return `${s}–${e}`;
  }

  function evaluateSchedulePhase(item) {
    if (!item || !item.tanggal) return 'upcoming';
    const dateStr = String(item.tanggal).slice(0, 10);
    const startStr = String(item.jam_mulai || '08:00').slice(0, 5);
    const endStr = String(item.jam_selesai || '10:00').slice(0, 5);

    const startDt = new Date(`${dateStr}T${startStr}:00`);
    const endDt = new Date(`${dateStr}T${endStr}:00`);
    const now = new Date();

    if (isNaN(startDt.getTime()) || isNaN(endDt.getTime())) return 'upcoming';
    if (now < startDt) return 'upcoming';
    if (now >= startDt && now <= endDt) return 'ongoing';
    return 'done';
  }

  function readJsonArray(key) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function writeJsonArray(key, list) {
    try {
      localStorage.setItem(key, JSON.stringify(list.slice(0, 60)));
    } catch (_) {}
  }

  function ensureToastContainer() {
    let container = document.getElementById('labkom-live-toast-stack');
    if (!container) {
      container = document.createElement('div');
      container.id = 'labkom-live-toast-stack';
      container.setAttribute('aria-live', 'polite');
      container.className = 'fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm w-full pointer-events-none px-4 sm:px-0';
      document.body.appendChild(container);
    }
    return container;
  }

  function showToast({ phase = 'done', title, message }) {
    const stack = ensureToastContainer();
    const toast = document.createElement('div');

    const borderMap = {
      upcoming: 'border-l-4 border-l-[#F59E0B]',
      ongoing: 'border-l-4 border-l-[#2563EB]',
      done: 'border-l-4 border-l-[#16A34A]',
      rejected: 'border-l-4 border-l-[#DC2626]'
    };

    const labelMap = {
      upcoming: 'AKAN DILAKUKAN',
      ongoing: 'SEDANG BERLANGSUNG',
      done: 'TELAH DILAKUKAN',
      rejected: 'PENGAJUAN DITOLAK'
    };

    toast.className = `pointer-events-auto bg-white rounded-xl shadow-xl border border-slate-200/90 ${borderMap[phase] || borderMap.done} p-3.5 transition-all duration-200`;
    toast.innerHTML = `
      <div class="flex items-start justify-between gap-2.5">
        <div>
          <span class="text-[10px] font-extrabold tracking-wider text-slate-400">${labelMap[phase] || 'NOTIFIKASI'}</span>
          <p class="text-xs font-bold text-[#0F172A] mt-0.5">${title}</p>
          <p class="text-[11px] text-slate-500 mt-0.5 leading-snug">${message}</p>
        </div>
        <button type="button" onclick="this.closest('.pointer-events-auto').remove()" class="text-slate-400 hover:text-slate-600 p-0.5">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    `;

    stack.appendChild(toast);
    setTimeout(() => {
      if (toast.parentNode) toast.remove();
    }, 5200);
  }

  // Dipanggil otomatis atau manual saat user mengajukan booking baru
  function emitNewBooking(bookingInput) {
    const labId = String(bookingInput.room_id || '1');
    const code = bookingInput.kode_booking
      || `LB-${labId.padStart(2, '0')}-${Date.now().toString().slice(-6)}`;

    const record = {
      id: bookingInput.id || Date.now(),
      kode_booking: code,
      room_id: Number(labId),
      room_name: bookingInput.room_name || ROOM_NAMES[labId] || `Lab Komputer ${labId}`,
      nama_peminjam: bookingInput.nama_peminjam || 'Mahasiswa',
      nim_nip: bookingInput.nim_nip || '-',
      tanggal: String(bookingInput.tanggal || '').slice(0, 10),
      jam_mulai: String(bookingInput.jam_mulai || '08:00').slice(0, 5),
      jam_selesai: String(bookingInput.jam_selesai || '10:00').slice(0, 5),
      jumlah_peserta: Number(bookingInput.jumlah_peserta || 20),
      keperluan: bookingInput.keperluan || 'Praktikum Lab',
      surat_pengantar: bookingInput.surat_pengantar || 'Surat_pengantar.pdf',
      status: 'pending',
      catatan_admin: '',
      created_at: new Date().toISOString()
    };

    const savedBookings = readJsonArray(STORAGE_BOOKINGS_KEY).filter(
      (b) => b.kode_booking !== code
    );
    savedBookings.unshift(record);
    writeJsonArray(STORAGE_BOOKINGS_KEY, savedBookings);

    const adminLogs = readJsonArray(STORAGE_ADMIN_LOGS_KEY);
    adminLogs.unshift({
      id: `new-incoming-${code}`,
      phase: 'upcoming',
      title: 'Permintaan Booking Baru Masuk',
      message: `${record.nama_peminjam} (${record.nim_nip}) mengajukan ${record.room_name} pada ${formatShortDate(record.tanggal)} (${formatTimeRange(record.jam_mulai, record.jam_selesai)}).`,
      bookingCode: code,
      read: false,
      timestamp: new Date().toISOString()
    });
    writeJsonArray(STORAGE_ADMIN_LOGS_KEY, adminLogs);

    const userNotifs = readJsonArray(STORAGE_USER_NOTIFS_KEY);
    userNotifs.unshift({
      id: `submitted-${code}`,
      kode_booking: code,
      nim_nip: record.nim_nip,
      phase: 'upcoming',
      title: `Pengajuan ${record.room_name} Terkirim`,
      message: `Kode ${code} menunggu persetujuan admin untuk jadwal ${formatShortDate(record.tanggal)}, ${formatTimeRange(record.jam_mulai, record.jam_selesai)}.`,
      status: 'pending',
      read: false,
      created_at: new Date().toISOString()
    });
    writeJsonArray(STORAGE_USER_NOTIFS_KEY, userNotifs);

    if (channel) {
      channel.postMessage({
        type: 'BOOKING_UPDATED',
        kode_booking: code,
        status: 'pending',
        source: 'user'
      });
    }

    return record;
  }

  // Inisialisasi global otomatis pada halaman manapun
  function startGlobalRealtimeWatcher() {
    const user = getActiveSessionUser();
    if (!user) return; // Abaikan di halaman login/register

    const isAdmin = String(user.role || '').toLowerCase() === 'admin';
    let knownStatuses = new Map();
    let initialRun = true;

    function updateBellBadges() {
      if (isAdmin) {
        const logs = readJsonArray(STORAGE_ADMIN_LOGS_KEY);
        const unread = logs.filter((n) => !n.read).length;
        const badge = document.getElementById('notif-unread-badge') || document.getElementById('notif-badge-count');
        if (badge && badge.id === 'notif-unread-badge') {
          badge.textContent = unread > 99 ? '99+' : String(unread);
          badge.classList.toggle('hidden', unread === 0);
        }
      } else {
        const notifs = readJsonArray(STORAGE_USER_NOTIFS_KEY).filter(
          (n) => !n.nim_nip || !user.nim_nip || String(n.nim_nip) === String(user.nim_nip)
        );
        const unread = notifs.filter((n) => !n.read).length;
        const badge = document.getElementById('user-notif-badge');
        if (badge) {
          badge.textContent = unread > 99 ? '99+' : String(unread);
          badge.classList.toggle('hidden', unread === 0);
        }

        const listEl = document.getElementById('user-notif-list');
        if (listEl) {
          if (notifs.length === 0) {
            listEl.innerHTML = '<div class="px-4 py-6 text-center text-xs text-slate-400">Belum ada pembaruan status peminjaman.</div>';
          } else {
            const phaseTag = {
              upcoming: '<span class="px-2 py-0.5 rounded bg-[#FEF3C7] text-[#B45309] text-[10px] font-bold">Akan</span>',
              ongoing: '<span class="px-2 py-0.5 rounded bg-[#DBEAFE] text-[#1D4ED8] text-[10px] font-bold">Sedang</span>',
              done: '<span class="px-2 py-0.5 rounded bg-[#DCFCE7] text-[#15803D] text-[10px] font-bold">Telah</span>'
            };
            listEl.innerHTML = notifs.slice(0, 20).map((n) => {
              const p = n.phase || (n.status === 'pending' ? 'upcoming' : 'done');
              return `
                <div class="px-4 py-3 ${n.read ? 'bg-white' : 'bg-[#EFF6FF]/60'} hover:bg-slate-50 transition">
                  <div class="flex items-center justify-between gap-2">
                    ${phaseTag[p] || phaseTag.done}
                    <span class="text-[10px] text-slate-400">${formatShortDate(n.created_at)}</span>
                  </div>
                  <p class="mt-1 font-bold text-xs text-[#0F172A]">${n.title}</p>
                  <p class="mt-0.5 text-[11px] text-slate-500 leading-snug">${n.message}</p>
                </div>
              `;
            }).join('');
          }
        }
      }
    }

    async function syncAllBookings() {
      const mergedMap = new Map();

      readJsonArray(STORAGE_BOOKINGS_KEY).forEach((item) => {
        mergedMap.set(item.kode_booking, {
          ...item,
          status: normalizeStatus(item.status)
        });
      });

      if (typeof apiRequest === 'function') {
        try {
          const res = await apiRequest('/bookings');
          const apiList = Array.isArray(res) ? res : (res.data || res.bookings || []);
          apiList.forEach((item) => {
            const labId = String(item.room_id || '1');
            const code = item.kode_booking || `LB-${labId.padStart(2, '0')}-${String(item.id).padStart(3, '0')}`;
            mergedMap.set(code, {
              id: item.id,
              kode_booking: code,
              room_id: Number(labId),
              room_name: item.room_name || item.nama_ruangan || ROOM_NAMES[labId] || `Lab Komputer ${labId}`,
              nama_peminjam: item.nama_peminjam || item.user_nama || 'Mahasiswa',
              nim_nip: item.nim_nip || '-',
              tanggal: String(item.tanggal || '').slice(0, 10),
              jam_mulai: String(item.jam_mulai || '08:00').slice(0, 5),
              jam_selesai: String(item.jam_selesai || '10:00').slice(0, 5),
              jumlah_peserta: item.jumlah_peserta || 20,
              keperluan: item.keperluan || 'Praktikum Lab',
              status: normalizeStatus(item.status),
              catatan_admin: item.catatan_admin || ''
            });
          });
        } catch (_) {}
      }

      const allItems = Array.from(mergedMap.values());
      const relevantItems = isAdmin
        ? allItems
        : allItems.filter((item) => {
            const matchNim = user.nim_nip && String(item.nim_nip || '') === String(user.nim_nip);
            const matchName = user.nama && String(item.nama_peminjam || '').toLowerCase() === String(user.nama).toLowerCase();
            return Boolean(matchNim || matchName);
          });

      relevantItems.forEach((b) => {
        const prev = knownStatuses.get(b.kode_booking);
        const current = b.status;

        if (!initialRun) {
          // Deteksi booking baru untuk Admin
          if (isAdmin && !prev && current === 'pending') {
            showToast({
              phase: 'upcoming',
              title: 'Permintaan Booking Baru Masuk',
              message: `${b.nama_peminjam} (${b.nim_nip}) mengajukan ${b.room_name} pada ${formatShortDate(b.tanggal)}.`
            });
          }

          // Deteksi perubahan keputusan Admin untuk User maupun tab Admin lain
          if (prev && prev !== current) {
            const isApproved = current === 'approved';
            const title = isApproved
              ? `Booking ${b.room_name} Disetujui`
              : `Booking ${b.room_name} Ditolak`;
            const message = isApproved
              ? `Pengajuan ${b.kode_booking} (${formatShortDate(b.tanggal)}, ${formatTimeRange(b.jam_mulai, b.jam_selesai)}) telah disetujui.`
              : `Alasan: ${b.catatan_admin || 'Jadwal bentrok dengan kegiatan akademik.'}`;

            if (!isAdmin) {
              const notifs = readJsonArray(STORAGE_USER_NOTIFS_KEY);
              notifs.unshift({
                id: `decision-${b.kode_booking}-${current}-${Date.now()}`,
                kode_booking: b.kode_booking,
                nim_nip: b.nim_nip,
                phase: 'done',
                title,
                message,
                status: current,
                read: false,
                created_at: new Date().toISOString()
              });
              writeJsonArray(STORAGE_USER_NOTIFS_KEY, notifs);
            }

            showToast({
              phase: isApproved ? 'done' : 'rejected',
              title,
              message
            });
          }
        }

        // Notifikasi aktivitas yang SEDANG berlangsung
        if (current === 'approved' && evaluateSchedulePhase(b) === 'ongoing') {
          const ongoingKey = `${isAdmin ? 'admin' : 'user'}-ongoing-${b.kode_booking}`;
          const storageKey = isAdmin ? STORAGE_ADMIN_LOGS_KEY : STORAGE_USER_NOTIFS_KEY;
          const logs = readJsonArray(storageKey);

          if (!logs.some((n) => n.id === ongoingKey)) {
            const title = `Sedang Berlangsung · ${b.room_name}`;
            const message = `Sesi ${b.keperluan} oleh ${b.nama_peminjam} sedang berlangsung (${formatTimeRange(b.jam_mulai, b.jam_selesai)}).`;
            logs.unshift({
              id: ongoingKey,
              kode_booking: b.kode_booking,
              nim_nip: b.nim_nip,
              phase: 'ongoing',
              title,
              message,
              status: 'approved',
              read: false,
              timestamp: new Date().toISOString(),
              created_at: new Date().toISOString()
            });
            writeJsonArray(storageKey, logs);

            if (!initialRun) {
              showToast({ phase: 'ongoing', title, message });
            }
          }
        }

        knownStatuses.set(b.kode_booking, current);
      });

      initialRun = false;
      updateBellBadges();

      // Panggil hook pembaruan tabel bila halaman menyediakannya
      if (typeof global.onLabkomRealtimeSync === 'function') {
        global.onLabkomRealtimeSync(relevantItems);
      }
    }

    if (channel) {
      channel.onmessage = (event) => {
        if (event.data && event.data.type === 'BOOKING_UPDATED') {
          syncAllBookings();
        }
      };
    }

    window.addEventListener('storage', (e) => {
      if (
        e.key === STORAGE_BOOKINGS_KEY ||
        e.key === STORAGE_USER_NOTIFS_KEY ||
        e.key === STORAGE_ADMIN_LOGS_KEY
      ) {
        syncAllBookings();
      }
    });

    syncAllBookings();
    setInterval(syncAllBookings, 4000);
  }

  global.LabkomRealtime = {
    emitNewBooking,
    showToast,
    markAllUserNotifsRead: function () {
      const updated = readJsonArray(STORAGE_USER_NOTIFS_KEY).map((n) => ({ ...n, read: true }));
      writeJsonArray(STORAGE_USER_NOTIFS_KEY, updated);
      const badge = document.getElementById('user-notif-badge');
      if (badge) badge.classList.add('hidden');
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startGlobalRealtimeWatcher);
  } else {
    startGlobalRealtimeWatcher();
  }
})(window);