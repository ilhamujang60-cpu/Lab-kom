(function () {
  const ROOM_FALLBACKS = [
    {
      id: 1,
      nama_ruangan: 'Lab Komputer 1',
      lokasi: 'Gedung Teknik · Lt. 2',
      kapasitas: 31,
      jumlah_pc: 30,
      fasilitas: ['AC', 'Proyektor / Smart TV', 'WiFi & LAN'],
      status: 'aktif',
      foto_url: 'assets/lab1.jpg'
    },
    {
      id: 2,
      nama_ruangan: 'Lab Komputer 2',
      lokasi: 'Gedung Teknik · Lt. 2',
      kapasitas: 24,
      jumlah_pc: 24,
      fasilitas: ['AC', 'Proyektor / Smart TV', 'WiFi & LAN'],
      status: 'aktif',
      foto_url: 'assets/lab2.jpg'
    }
  ];

  const syncChannel = ('BroadcastChannel' in window)
    ? new BroadcastChannel('labkom_realtime_sync')
    : null;

  let cachedAllBookings = [];
  let cachedRooms = [];
  let previousPendingIds = null;
  let previousUserDecisionIds = null;
  let latestUserNotifs = [];

  function getActiveSessionUser() {
    const keys = ['labkom_user', 'labkom_session', 'user'];
    for (const key of keys) {
      try {
        const raw = JSON.parse(localStorage.getItem(key) || 'null');
        const u = raw && raw.user ? raw.user : raw;
        if (u && (u.nama_lengkap || u.nama || u.email || u.nim_nip)) {
          return u;
        }
      } catch (_) {}
    }
    return null;
  }

  function normalizeStatus(raw) {
    const s = String(raw || 'pending').toLowerCase().trim();
    if (['approved', 'disetujui', 'completed', 'selesai'].includes(s)) return 'approved';
    if (['rejected', 'ditolak', 'cancelled', 'dibatalkan'].includes(s)) return 'rejected';
    return 'pending';
  }

  function normalizeDate(rawDate) {
    if (!rawDate) return '';
    const str = String(rawDate).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
      const dt = new Date(str);
      if (!Number.isNaN(dt.getTime())) {
        const y = dt.getFullYear();
        const m = String(dt.getMonth() + 1).padStart(2, '0');
        const d = String(dt.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
      return str.slice(0, 10);
    }
    return str.slice(0, 10);
  }

  function normalizeRoom(raw, idx) {
    const id = Number(raw.id ?? idx + 1) || idx + 1;
    return {
      id,
      nama_ruangan: raw.nama_ruangan || raw.nama_lab || raw.name || `Lab Komputer ${id}`,
      lokasi: raw.lokasi || 'Gedung Teknik · Lt. 2',
      kapasitas: Number(raw.kapasitas ?? raw.kapasitas_total ?? raw.capacity ?? 30),
      jumlah_pc: Number(raw.jumlah_pc ?? raw.pc_aktif ?? raw.kapasitas_total ?? 30),
      fasilitas: Array.isArray(raw.fasilitas)
        ? raw.fasilitas
        : String(raw.fasilitas || 'AC, Proyektor, WiFi').split(',').map((f) => f.trim()),
      status: String(raw.status ?? raw.status_lab ?? 'aktif').toLowerCase(),
      foto_url: raw.foto_url || `assets/lab${id}.jpg`
    };
  }

  function normalizeBooking(raw, idx, roomMap) {
    const labId = Number(raw.room_id ?? raw.lab_id ?? 1) || 1;
    const tanggal = normalizeDate(raw.tanggal ?? raw.tanggal_pinjam);
    const dateCompact = tanggal.replace(/-/g, '').slice(2) || '261205';
    const idPart = String(raw.id ?? idx + 1).padStart(3, '0');
    const code = raw.kode_booking || `LB-${String(labId).padStart(2, '0')}-${dateCompact}-${idPart}`;
    const roomObj = roomMap.get(labId);

    return {
      id: raw.id ?? Date.now() + idx,
      kode_booking: code,
      user_id: raw.user_id ?? null,
      room_id: labId,
      room_name: raw.room_name || raw.nama_ruangan || raw.nama_lab || (roomObj && roomObj.nama_ruangan) || `Lab Komputer ${labId}`,
      nama_peminjam: raw.nama_peminjam || raw.nama_lengkap || raw.user_nama || raw.nim_nip || `User #${raw.user_id || idx + 1}`,
      nim_nip: String(raw.nim_nip || '-'),
      email: raw.email || raw.email_peminjam || '',
      tanggal,
      jam_mulai: String(raw.jam_mulai || '08:00').slice(0, 5),
      jam_selesai: String(raw.jam_selesai || '10:00').slice(0, 5),
      jumlah_peserta: Number(raw.jumlah_peserta ?? raw.peserta ?? 20),
      keperluan: raw.keperluan || 'Peminjaman Lab',
      surat_pengantar: raw.surat_pengantar || raw.file_surat_pengantar || 'Surat_pengantar.pdf',
      status: normalizeStatus(raw.status),
      catatan_admin: raw.catatan_admin || raw.alasan_penolakan || '',
      created_at: raw.created_at || `${tanggal}T08:00:00`
    };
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

  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function fetchAndSyncAll() {
    const user = getActiveSessionUser();
    const token = localStorage.getItem('labkom_token');
    const isAdminSession =
      window.location.pathname.includes('admin') ||
      (user && String(user.role).toLowerCase() === 'admin');

    // 1. Sinkronkan Data Ruangan (/api/rooms + localStorage)
    let roomList = [];
    try {
      const storedRooms = JSON.parse(localStorage.getItem('labkom_rooms') || 'null');
      if (Array.isArray(storedRooms) && storedRooms.length > 0) {
        roomList = storedRooms.map(normalizeRoom);
      }
    } catch (_) {}

    if (typeof apiRequest === 'function') {
      try {
        const resRooms = await apiRequest('/rooms');
        const apiRooms = Array.isArray(resRooms) ? resRooms : (resRooms?.data || resRooms?.rooms || []);
        if (apiRooms.length > 0) {
          roomList = apiRooms.map(normalizeRoom);
          localStorage.setItem('labkom_rooms', JSON.stringify(roomList));
        }
      } catch (_) {}
    }

    if (roomList.length === 0) {
      roomList = ROOM_FALLBACKS.map(normalizeRoom);
    }
    cachedRooms = roomList;
    const roomMap = new Map(roomList.map((r) => [r.id, r]));

    // 2. Sinkronkan Data Peminjaman dari API (/bookings untuk Admin, /bookings/my untuk Member)
    let syncedList = [];
    let apiSucceeded = false;

    if (typeof apiRequest === 'function' && token) {
      try {
        const endpoint = isAdminSession ? '/bookings' : '/bookings/my';
        const resBookings = await apiRequest(endpoint);
        const apiBookings = Array.isArray(resBookings)
          ? resBookings
          : (Array.isArray(resBookings?.data) ? resBookings.data : (Array.isArray(resBookings?.bookings) ? resBookings.bookings : []));

        syncedList = apiBookings.map((raw, idx) => normalizeBooking(raw, idx, roomMap));
        apiSucceeded = true;

        if (isAdminSession) {
          localStorage.setItem('labkom_saved_bookings', JSON.stringify(syncedList));
        } else {
          // Perbarui cache lokal milik user aktif tanpa menghapus milik akun lain di browser yang sama
          let existingLocal = [];
          try {
            existingLocal = JSON.parse(localStorage.getItem('labkom_saved_bookings') || '[]');
            if (!Array.isArray(existingLocal)) existingLocal = [];
          } catch (_) {
            existingLocal = [];
          }
          const othersLocal = existingLocal.filter((entry) => !isBookingOwnedByUser(entry, user));
          const merged = [...syncedList, ...othersLocal];
          localStorage.setItem('labkom_saved_bookings', JSON.stringify(merged));
        }
      } catch (_) {}
    }

    if (!apiSucceeded) {
      const mergedBookings = new Map();
      try {
        const localSaved = JSON.parse(localStorage.getItem('labkom_saved_bookings') || '[]');
        if (Array.isArray(localSaved)) {
          localSaved.forEach((raw, idx) => {
            const norm = normalizeBooking(raw, idx, roomMap);
            mergedBookings.set(norm.kode_booking, norm);
          });
        }
      } catch (_) {}
      syncedList = Array.from(mergedBookings.values());
    }

    cachedAllBookings = syncedList;

    // 3. Perbarui UI sesuai peran halaman aktif (Admin vs User/Member)
    const isAdminPage = window.location.pathname.includes('admin');

    if (isAdminSession) {
      updateAdminGlobalUI(cachedAllBookings, cachedRooms);
    } else {
      const userBookings = apiSucceeded
        ? cachedAllBookings
        : filterBookingsForCurrentUser(cachedAllBookings, user);
      updateUserGlobalUI(userBookings);
      if (typeof window.onLabkomRealtimeSync === 'function') {
        window.onLabkomRealtimeSync(userBookings, cachedAllBookings, cachedRooms);
      }
    }

    if (isAdminPage && typeof window.onLabkomRealtimeSync === 'function') {
      window.onLabkomRealtimeSync(cachedAllBookings, cachedRooms);
    }
  }

  function isBookingOwnedByUser(b, user) {
    if (!b || !user) return false;
    const activeName = String(user.nama_lengkap || user.nama || '').toLowerCase().trim();
    const activeNim = String(user.nim_nip || '').trim();
    const activeEmail = String(user.email || '').toLowerCase().trim();
    const activeId = user.id != null ? String(user.id) : '';

    if (activeId && b.user_id != null && String(b.user_id) === activeId) return true;
    if (activeNim && activeNim !== '-' && String(b.nim_nip || '').trim() === activeNim) return true;
    if (activeEmail && String(b.email || '').toLowerCase().trim() === activeEmail) return true;
    if (activeName && String(b.nama_peminjam || '').toLowerCase().trim() === activeName) return true;
    return false;
  }

  function filterBookingsForCurrentUser(bookings, user) {
    if (!user) return [];
    return bookings.filter((b) => isBookingOwnedByUser(b, user));
  }

  function updateAdminGlobalUI(bookings, rooms) {
    const pending = bookings.filter((b) => b.status === 'pending');
    const isInventoryPage = window.location.pathname.includes('admin-inventaris');

    const pillEl = document.getElementById('sidebar-pending-pill');
    if (pillEl) pillEl.textContent = String(pending.length);

    const statPendingEl = document.getElementById('stat-pending-count');
    if (statPendingEl) statPendingEl.textContent = String(pending.length);

    if (!isInventoryPage) {
      const badgeCountEl = document.getElementById('notif-badge-count');
      if (badgeCountEl) badgeCountEl.textContent = `${pending.length} Menunggu`;

      const notifDotEl = document.getElementById('notif-dot');
      if (notifDotEl) notifDotEl.classList.toggle('hidden', pending.length === 0);

      const notifListEl = document.getElementById('notif-list');
      if (notifListEl) {
        if (pending.length === 0) {
          notifListEl.innerHTML = '<div class="px-4 py-4 text-center text-slate-400">Tidak ada pengajuan menunggu.</div>';
        } else {
          notifListEl.innerHTML = pending.slice(0, 6).map((item) => `
            <a href="admin.html" class="block px-4 py-3 hover:bg-slate-50 transition">
              <p class="font-bold text-[#0F172A]">${escapeHtml(item.nama_peminjam)} &middot; ${escapeHtml(item.room_name)}</p>
              <p class="text-slate-500 mt-0.5">${formatShortDate(item.tanggal)}, ${escapeHtml(item.jam_mulai)} - ${escapeHtml(item.jam_selesai)}</p>
              <p class="text-[11px] text-[#2563EB] mt-0.5 truncate">${escapeHtml(item.keperluan)}</p>
            </a>
          `).join('');
        }
      }
    }

    const activeRoomsCount = rooms.filter((r) => r.status === 'aktif' || r.status === 'tersedia').length;
    const roomSummaryEl = document.getElementById('stat-rooms-available');
    if (roomSummaryEl) {
      roomSummaryEl.textContent = `${activeRoomsCount} / ${rooms.length}`;
    }

    const currentIds = new Set(pending.map((p) => String(p.kode_booking)));
    if (previousPendingIds !== null) {
      const hasNewPending = pending.some((p) => !previousPendingIds.has(String(p.kode_booking)));
      if (hasNewPending) {
        showRealtimeToast('Pengajuan peminjaman laboratorium baru masuk.');
      }
    }
    previousPendingIds = currentIds;
  }

  function getReadUserNotifSet() {
    const readIds = new Set();
    try {
      const list = JSON.parse(localStorage.getItem('labkom_user_read_notifs') || '[]');
      if (Array.isArray(list)) {
        list.forEach((id) => readIds.add(String(id)));
      }
    } catch (_) {}
    try {
      const legacy = JSON.parse(localStorage.getItem('labkom_user_notifications') || '[]');
      if (Array.isArray(legacy)) {
        legacy.forEach((n) => {
          if (n && n.read === true) {
            if (n.id) readIds.add(String(n.id));
            if (n.kode_booking && n.status) readIds.add(`booking_${n.kode_booking}_${n.status}`);
          }
        });
      }
    } catch (_) {}
    return readIds;
  }

  function updateUserGlobalUI(userBookings) {
    const listEl = document.getElementById('user-notif-list');
    const badgeEl = document.getElementById('user-notif-badge');
    const readSet = getReadUserNotifSet();

    const statusNotifs = userBookings
      .filter((b) => b.status === 'approved' || b.status === 'rejected')
      .map((b) => {
        const notifId = `booking_${b.kode_booking}_${b.status}`;
        return {
          id: notifId,
          kode_booking: b.kode_booking,
          title: b.status === 'approved'
            ? `Booking ${b.room_name} Disetujui`
            : `Booking ${b.room_name} Ditolak`,
          message: b.status === 'approved'
            ? `Jadwal ${formatShortDate(b.tanggal)} (${b.jam_mulai}-${b.jam_selesai}) siap digunakan.`
            : (b.catatan_admin ? `Alasan: ${b.catatan_admin}` : 'Pengajuan ditolak oleh admin.'),
          status: b.status,
          read: readSet.has(notifId),
          created_at: b.created_at
        };
      });

    latestUserNotifs = statusNotifs;

    const currentDecisionIds = new Set(statusNotifs.map((n) => n.id));
    if (previousUserDecisionIds !== null) {
      const newlyUpdated = statusNotifs.find((n) => !previousUserDecisionIds.has(n.id));
      if (newlyUpdated) {
        showRealtimeToast(`${newlyUpdated.title}: ${newlyUpdated.message}`);
      }
    }
    previousUserDecisionIds = currentDecisionIds;

    const unreadCount = statusNotifs.filter((n) => !n.read).length;
    if (badgeEl) badgeEl.classList.toggle('hidden', unreadCount === 0);

    if (!listEl) return;

    if (statusNotifs.length === 0) {
      listEl.innerHTML = '<div class="px-4 py-6 text-center text-xs text-slate-400">Belum ada pembaruan status peminjaman.</div>';
      return;
    }

    listEl.innerHTML = statusNotifs.slice(0, 6).map((n) => `
      <div class="px-4 py-3 ${n.read ? 'bg-white' : 'bg-[#EFF6FF]/60'}">
        <p class="font-bold text-[#0F172A]">${escapeHtml(n.title)}</p>
        <p class="text-slate-500 mt-0.5 leading-snug">${escapeHtml(n.message)}</p>
      </div>
    `).join('');
  }

  function showRealtimeToast(input) {
    const text = typeof input === 'string'
      ? input
      : [input?.title, input?.message].filter(Boolean).join(' — ');
    if (!text) return;

    let toast = document.getElementById('labkom-live-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'labkom-live-toast';
      toast.className = 'fixed bottom-5 right-5 z-50 max-w-xs rounded-xl bg-[#0038B8] text-white px-4 py-3 text-xs font-semibold shadow-xl transition-opacity duration-300';
      document.body.appendChild(toast);
    }
    toast.textContent = text;
    toast.style.opacity = '1';
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      toast.style.opacity = '0';
    }, 4000);
  }

  window.LabkomRealtime = {
    refreshAll: fetchAndSyncAll,
    getAllBookings: () => cachedAllBookings,
    getRooms: () => cachedRooms,
    showToast: showRealtimeToast,
    notifyChange: (payload) => {
      if (syncChannel) syncChannel.postMessage(payload || { type: 'SYNC_NOW' });
      fetchAndSyncAll();
    },
    markAllUserNotifsRead: () => {
      try {
        const readSet = getReadUserNotifSet();
        latestUserNotifs.forEach((n) => readSet.add(n.id));
        localStorage.setItem('labkom_user_read_notifs', JSON.stringify(Array.from(readSet)));

        const list = JSON.parse(localStorage.getItem('labkom_user_notifications') || '[]');
        if (Array.isArray(list) && list.length > 0) {
          const updated = list.map((n) => ({ ...n, read: true }));
          localStorage.setItem('labkom_user_notifications', JSON.stringify(updated));
        }

        const badgeEl = document.getElementById('user-notif-badge');
        if (badgeEl) badgeEl.classList.add('hidden');
        updateUserGlobalUI(cachedAllBookings);
      } catch (_) {}
    }
  };

  window.addEventListener('storage', (e) => {
    if (['labkom_saved_bookings', 'labkom_rooms', 'labkom_user_notifications', 'labkom_user_read_notifs'].includes(e.key)) {
      fetchAndSyncAll();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) fetchAndSyncAll();
  });

  if (syncChannel) {
    syncChannel.onmessage = () => fetchAndSyncAll();
  }

  fetchAndSyncAll();
  setInterval(fetchAndSyncAll, 8000);
})();
