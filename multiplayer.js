
/* Multijugador de Juegos DCP. Se carga dentro del iframe de cada juego.
   La API GamesOnline está en la página principal (index.html). */
(() => {
  "use strict";

  function getOnline() {
    try {
      const api = window.parent && window.parent !== window
        ? window.parent.GamesOnline
        : window.GamesOnline;

      if (!api) {
        throw new Error("No se encuentra la conexión online. Abre el juego desde Juegos DCP y recarga la página.");
      }
      return api;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("No se encuentra")) throw error;
      throw new Error("No se puede acceder a Juegos DCP. Comprueba que el juego está abierto desde index.html.");
    }
  }

  window.installMultiplayer = function installMultiplayer(cfg) {
    const game = document.querySelector(".game");
    if (!game) throw new Error("No se encontró el tablero del juego.");

    document.getElementById("multiplayerPanel")?.remove();

    const box = document.createElement("section");
    box.id = "multiplayerPanel";
    box.className = "card";
    box.style.cssText = "width:min(100%,760px);margin:0 auto 14px;display:flex;gap:8px;align-items:center;flex-wrap:wrap";

    box.innerHTML = `
      <b>🌐 Multijugador</b>
      <span id="mpInfo" role="status" aria-live="polite" style="color:#98a0b3;flex:1;min-width:180px">
        Juega online con usuarios registrados
      </span>
      <button id="mpCreate" class="pri" type="button">Crear sala</button>
      <input id="mpCode" maxlength="6" placeholder="Código" aria-label="Código de sala"
        autocomplete="off" spellcheck="false"
        style="width:110px;margin:0;text-transform:uppercase">
      <button id="mpJoin" type="button">Unirse</button>
      <button id="mpLeave" type="button" hidden>Salir de sala</button>
    `;

    document.body.insertBefore(box, game);

    const $ = id => box.querySelector("#" + id);
    const info = message => {
      $("mpInfo").textContent = message;
    };

    const M = {
      active: false,
      room: null,
      seat: -1,
      version: 0,
      players: [],
      unwatch: null,
      busy: false,

      getTurn: cfg.getTurn,

      identity() {
        return getOnline().identity();
      },

      isMyTurn() {
        if (!this.active || !this.room ||
            this.players.length !== this.room.capacity) return false;

        const me = this.identity();

        return !!me &&
          this.players[this.seat] === me.id &&
          this.room.turn_seat === this.seat;
      },

      async publish() {
        if (!this.active || this.busy || !this.isMyTurn()) return;

        this.busy = true;

        try {
          const api = getOnline();

          const result = await api.move(
            this.room.id,
            this.version,
            cfg.getState(),
            cfg.getTurn(),
            cfg.isOver?.() ? "finished" : "playing"
          );

          this.version = Number(result?.version ?? this.version + 1);

          if (result && typeof result === "object") {
            this.room = { ...this.room, ...result };
            this.players = result.player_ids || this.players;
          } else {
            this.room.turn_seat = cfg.getTurn();
          }

          this.paint();

        } catch (error) {
          info("No se pudo sincronizar: " +
            (error?.message || "Error desconocido"));

          try {
            const latest = await getOnline().get(this.room.id);
            this.applyRemote(latest);
          } catch (_) {}

        } finally {
          this.busy = false;
        }
      },

      applyRemote(row) {
        if (!row || Number(row.version) <= this.version) return;

        this.version = Number(row.version);
        this.room = { ...this.room, ...row };
        this.players = row.player_ids || this.players;

        if (row.state) cfg.setState(row.state);

        this.paint();
      },

      async attach(room, seat) {
        if (!room || !room.id) {
          throw new Error("Supabase no devolvió una sala válida.");
        }

        if (this.unwatch) this.unwatch();

        this.room = room;
        this.seat = seat;
        this.players = room.player_ids || [];
        this.version = Number(room.version || 0);
        this.active = true;

        cfg.onMode?.(seat, this.players.length);

        this.unwatch = await getOnline().watch(room.id, row => {
          try {
            this.applyRemote(row);
          } catch (error) {
            info("Error al actualizar la partida: " + error.message);
          }
        });

        this.paint();
      },

      paint() {
        if (this.active && this.room) {
          const count = this.players.length;

          const turnText = count < this.room.capacity
            ? "Esperando jugadores"
            : this.room.status === "finished"
              ? "Partida finalizada"
              : this.isMyTurn() ? "Tu turno" : "Turno del rival";

          info(`Sala ${this.room.code} · ${count}/${this.room.capacity} jugadores · ${turnText}`);

        } else {
          info("Juega online con usuarios registrados");
        }

        $("mpCreate").hidden = this.active;
        $("mpJoin").hidden = this.active;
        $("mpCode").hidden = this.active;
        $("mpLeave").hidden = !this.active;
      },

      async create() {
        try {
          const api = getOnline();

          if (!api.identity()) {
            throw new Error("Inicia sesión con tu cuenta en Juegos DCP antes de crear una sala.");
          }

          const capacity = Number(cfg.capacity());

          if (![2, 4].includes(capacity) ||
              (cfg.game !== "parchis" && capacity !== 2)) {
            throw new Error("Número de jugadores no válido para este juego.");
          }

          info("Creando sala…");

          const room = await api.create(
            cfg.game,
            capacity,
            cfg.getState()
          );

          await this.attach(room, 0);

          info(`Sala ${room.code} creada. Comparte el código con tus amigos.`);

        } catch (error) {
          info(error?.message || "No se pudo crear la sala.");
        }
      },

      async join() {
        try {
          const api = getOnline();

          if (!api.identity()) {
            throw new Error("Inicia sesión con tu cuenta en Juegos DCP antes de unirte.");
          }

          const code = $("mpCode").value.trim().toUpperCase();

          if (!/^[A-Z0-9]{6}$/.test(code)) {
            throw new Error("Escribe un código de sala válido de 6 caracteres.");
          }

          info("Buscando sala…");

          const room = await api.join(code);
          const me = api.identity();

          const seat = (room.player_ids || []).findIndex(
            id => id === me.id
          );

          if (seat < 0) {
            throw new Error("No se pudo asignar tu plaza en la sala.");
          }

          await this.attach(room, seat);

          if (room.state) cfg.setState(room.state);

          this.paint();

        } catch (error) {
          info(error?.message || "No se pudo entrar en la sala.");
        }
      },

      leave() {
        if (this.unwatch) this.unwatch();

        this.unwatch = null;
        this.active = false;
        this.room = null;
        this.seat = -1;
        this.version = 0;
        this.players = [];

        this.paint();
        cfg.onLeave?.();
      }
    };

    $("mpCreate").addEventListener("click", async () => {
      if (M.busy || M.active) return;

      M.busy = true;
      $("mpCreate").disabled = true;

      try {
        await M.create();
      } finally {
        M.busy = false;
        $("mpCreate").disabled = false;
      }
    });

    $("mpJoin").addEventListener("click", async () => {
      if (M.busy || M.active) return;

      M.busy = true;
      $("mpJoin").disabled = true;

      try {
        await M.join();
      } finally {
        M.busy = false;
        $("mpJoin").disabled = false;
      }
    });

    $("mpCode").addEventListener("input", () => {
      $("mpCode").value = $("mpCode").value
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "")
        .slice(0, 6);
    });

    $("mpCode").addEventListener("keydown", event => {
      if (event.key === "Enter") $("mpJoin").click();
    });

    $("mpLeave").addEventListener("click", () => M.leave());

    window.MP = M;

    return M;
  };
})();
