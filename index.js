process.on('unhandledRejection', error => {
  console.error('Ошибка:', error);
});

const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('./playlists.db');

const Discord = require('discord.js');
const { EmbedBuilder } = require('discord.js');
const { joinVoiceChannel, createAudioPlayer, createAudioResource } = require('@discordjs/voice');
const { prefix, token } = require('./config.json');
const { exec } = require('child_process'); 
const { AudioPlayerStatus } = require('@discordjs/voice');
const fs = require('fs');
const { server } = require('typescript');

const queue = new Map();

const client = new Discord.Client({
  intents: [
      Discord.GatewayIntentBits.Guilds,
      Discord.GatewayIntentBits.GuildVoiceStates,
      Discord.GatewayIntentBits.GuildMessages,
      Discord.GatewayIntentBits.MessageContent
  ]
});

client.login(token);

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS server_playlists (
      guild_id TEXT PRIMARY KEY
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS playlist_songs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT,
      url TEXT,
      title TEXT,
      duration INTEGER,
      added_by TEXT,
      added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (guild_id) REFERENCES server_playlists(guild_id)
    )
  `);
});

db.on('trace', (sql) => console.log('SQL:', sql));

function cleanupTempFile(filePath) {
  if (filePath && fs.existsSync(filePath)) {
      try {
          fs.unlinkSync(filePath);
      } catch (err) {
          console.error('Ошибка при удалении временного файла:', err);
      }
  }
}

async function getRuTubeAudioUrl(url) {
  return new Promise((resolve, reject) => {
    exec(`yt-dlp --dump-json ${url}`, (error, stdout, stderr) => {
      if (error) {
        console.error('Ошибка получения аудио:', error, stderr);
        reject(new Error('Не удалось получить аудиопоток с RuTube'));
        return;
      }

      try {
        const songInfo = JSON.parse(stdout);
        resolve(songInfo.url);
      } catch (parseError) {
        console.error('Ошибка парсинга JSON:', parseError);
        reject(new Error('Неверный формат данных от yt-dlp'));
      }
    });
  });
}

async function getSongInfo(url) {
  return new Promise((resolve, reject) => {
    exec(`yt-dlp --dump-json ${url}`, (error, stdout, stderr) => {
      if (error) {
        console.error('Ошибка получения информации о песне:', error, stderr);
        reject(new Error('Не удалось получить информацию о треке'));
        return;
      }

      try {
        const Info = JSON.parse(stdout);
        const songInfo = {
          thumbnail: Info.thumbnail,
          title: Info.title,
          duration: Info.duration,
          description: Info.description,
          url: Info.url || url // Добавляем исходный URL как fallback
        };
        resolve(songInfo);
      } catch (parseError) {
        console.error('Ошибка парсинга JSON:', parseError);
        reject(new Error('Неверный формат данных от yt-dlp'));
      }
    });
  });
}

function converttime(duration) {
  if (!duration) return null;
  const minutes = Math.floor((duration / 60));
  const sec = (duration % 60);
  return `${minutes}:${sec < 10 ? '0' : ''}${sec}`;
}

client.once('ready', () => {
  console.log('Ready!');
});

client.once('reconnecting', () => {
  console.log('Reconnecting!');
});

client.once('disconnect', () => {
  console.log('Disconnect!');
});

client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  if (message.author.id == 250982971950104577) message.reply("Пользователь выше любит грязные пяточки");
  if (!message.content.startsWith(prefix)) return;

  const serverQueue = queue.get(message.guild.id);
  if (message.content.startsWith(`${prefix}playlist`)) {
  playPlaylist(message, serverQueue);
  return;
  }else if (message.content.startsWith(`${prefix}play`)) {
    const args = message.content.split(' ').slice(1);
      const url = args[0];
      if (!url || !url.includes('rutube.ru')) {
        return message.reply('❌ Укажите корректную ссылку на RuTube!');
    }
      execute(message, serverQueue);
      return;
  } else if (message.content.startsWith(`${prefix}skip`)) {
      skipSong(message);
      return;
  } else if (message.content.startsWith(`${prefix}stop`)) {
      stopSong(message, serverQueue);
      return;
  } else if (message.content.startsWith(`${prefix}add`)) {
      addToPlaylist(message);
      return;
  } else if (message.content.startsWith(`${prefix}list`)) {
      showPlaylist(message);
      return;
  } else if (message.content.startsWith(`${prefix}remove`)) {
      removeFromPlaylist(message);
      return;
  }
  else {
      message.channel.send('Введите корректную команду!')
  }
});

async function execute(message, serverQueue, url = null) {
  
  if (!url) {
      const args = message.content.split(' ').slice(1);
      url = args[0];
  }
  
  if (!url || !url.includes('rutube.ru')) {
      return message.reply('❌ Укажите корректную ссылку на RuTube!');
  }

  const voiceChannel = message.member.voice.channel;
  if (!voiceChannel) return message.reply('❌ Зайдите в голосовой канал!');

    if (!serverQueue) {
      try {
        const songInfo = await getSongInfo(url);
        const song = {
            title: songInfo.title,
            url: url,
            audioUrl: await getRuTubeAudioUrl(url),
            requestor: message.author
        };

        const queueConstruct = {
            textChannel: message.channel,
            voiceChannel: voiceChannel,
            connection: null,
            songs: [song], // Сразу добавляем текущий трек
            currentTempFile: null,
            player: createAudioPlayer(),
            playing: true
        };

        queue.set(message.guild.id, queueConstruct);
          
        const connection = joinVoiceChannel({
            channelId: voiceChannel.id,
            guildId: message.guild.id,
            adapterCreator: message.guild.voiceAdapterCreator
        });
          
        queueConstruct.connection = connection;
        connection.subscribe(queueConstruct.player);
        const Embed = new EmbedBuilder();
        Embed.setColor('FF0099');
        const songInfo1 = await getSongInfo(url);
        Embed.setTitle(songInfo1.title);
        Embed.setDescription(songInfo1.description);
        const seconds = await converttime(songInfo1.duration);
        Embed.addFields(
          { name: 'Длительность видео', value: seconds.toString() },
        )
        Embed.setThumbnail(songInfo1.thumbnail);
        message.channel.send({ embeds: [Embed] });
        setImmediate(() => playSong(message.guild, queueConstruct.songs[0]));

      } catch (error) {
        console.error(error);
        message.reply('⚠️ Ошибка при обработке RuTube видео');
      }
    } else {
      try {
        const songInfo = await getSongInfo(url);
        const song = {
            title: songInfo.title,
            url: url,
            audioUrl: await getRuTubeAudioUrl(url),
            requestor: message.author
        };
        serverQueue.songs.push(song);
        message.channel.send(`🎵 **${song.title}** добавлен в очередь!`);
      }catch (error) {
          console.error(error);
          message.reply('⚠️ Ошибка при обработке RuTube видео');
        }
      }
}

// Функция для воспроизведения треков
async function playSong(guild, song) {
  const serverQueue = queue.get(guild.id);
  if (!serverQueue || !song) return;

  // Удаляем все предыдущие обработчики
  serverQueue.player.removeAllListeners();

  try {
    // 1. Получаем аудиопоток
    const audioUrl = await getRuTubeAudioUrl(song.url);
    if (!audioUrl) throw new Error('Не удалось получить аудио');

    // 2. Создаем временный файл
    const tempFile = `temp_${Date.now()}.mp3`;
    await new Promise((resolve, reject) => {
      exec(`ffmpeg -i "${audioUrl}" -f mp3 ${tempFile}`, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });

    serverQueue.currentTempFile = tempFile;

    // 3. Воспроизводим
    const resource = createAudioResource(fs.createReadStream(tempFile));
    serverQueue.player.play(resource);
    serverQueue.textChannel.send(`🎶 Сейчас играет: **${song.title}**`);

    // 4. Обработчик окончания трека
    serverQueue.player.once(AudioPlayerStatus.Idle, () => {
      cleanupTempFile(tempFile);
      
      // Удаляем текущий трек из очереди ПЕРЕД воспроизведением следующего
      const playedSong = serverQueue.songs.shift();
      if (serverQueue.songs.length > 0) {
        // Если есть еще треки, играем следующий
        playSong(guild, serverQueue.songs[0]);
      } else {
        // Если очередь пуста, отключаемся
        serverQueue.textChannel.send('Больше нет треков в очереди!');
        serverQueue.connection.destroy();
        queue.delete(guild.id);
      }
    });

  } catch (error) {
    console.error('Play error:', error);
    cleanupTempFile(serverQueue.currentTempFile);
    serverQueue.textChannel.send(`⚠️ Ошибка воспроизведения: ${song.title}`);
    
    // Удаляем проблемный трек и пробуем следующий
    const failedSong = serverQueue.songs.shift();
    if (serverQueue.songs.length > 0) {
      playSong(guild, serverQueue.songs[0]);
    } else {
      serverQueue.connection.destroy();
      queue.delete(guild.id);
    }
  }
}

async function skipSong(message) {
  guild = message.guild;
  const serverQueue = queue.get(guild.id);
  if(!serverQueue) message.channel.send("❌ Нет трека в очереди");
  else{
    if(serverQueue.songs.length == 1){
      serverQueue.songs.shift();
      stopSong(message);
    }
    const nextSong = serverQueue.songs.shift();
    if(!nextSong){
      stopSong(message);
    }
    else{
      playSong(guild, serverQueue.songs[0]);
    }
  }
}

async function stopSong(message) {
  guild = message.guild;
  const serverQueue = queue.get(guild.id);
  if (serverQueue.player) {
    message.channel.send("Останавливаю проигрывание!");
    serverQueue.player.stop();
    serverQueue.songs = [];
    queue.delete(guild.id);
    serverQueue.connection.destroy();
    if (serverQueue.currentTempFile) {
      cleanupTempFile(serverQueue.currentTempFile);
    }
  }
}

async function addToPlaylist(message) {
  try {
    const args = message.content.split(' ').slice(1);
    const url = args[0];

    // Жёсткая валидация URL
    if (!url || !url.match(/https?:\/\/(www\.)?rutube\.ru\/video\/\w+/)) {
      return message.reply('❌ Неверный формат ссылки! Пример: `!add https://rutube.ru/video/123...`');
    }

    const existingTrack = await new Promise((resolve, reject) => {
      db.get(
        `SELECT id FROM playlist_songs WHERE guild_id = ? AND url = ?`,
        [message.guild.id, url],
        (err, row) => err ? reject(err) : resolve(row))
    });

    if (existingTrack) {
      return message.reply('❌ Этот трек уже есть в плейлисте!');
    }

    // Получаем информацию о треке
    const songInfo = await getSongInfo(url);
    if (!songInfo) throw new Error('Не удалось получить информацию о треке');

    // Начинаем транзакцию
    await new Promise((resolve, reject) => {
      db.serialize(() => {
        db.run('BEGIN TRANSACTION');

        // 1. Создаём плейлист сервера (если не существует)
        db.run(
          `INSERT OR IGNORE INTO server_playlists (guild_id) VALUES (?)`,
          [message.guild.id],
          function(err) {
            if (err) {
              db.run('ROLLBACK');
              return reject(err);
            }

            // 2. Добавляем трек
            db.run(
              `INSERT INTO playlist_songs (guild_id, url, title, duration, added_by) VALUES (?, ?, ?, ?, ?)`,
              [
                message.guild.id,
                url,
                songInfo.title || 'Без названия',
                songInfo.duration || 0,
                message.author.id
              ],
              function(err) {
                if (err) {
                  db.run('ROLLBACK');
                  return reject(err);
                }

                db.run('COMMIT', (err) => {
                  if (err) return reject(err);
                  resolve();
                });
              }
            );
          }
        );
      });
    });

    return message.reply(`🎵 Трек "${songInfo.title}" успешно добавлен!`);
  } catch (error) {
    console.error('Ошибка в addToPlaylist:', error);
    return message.reply('⚠️ Произошла ошибка при добавлении трека. Попробуйте снова.');
  }
}

async function playPlaylist(message) {
  let serverQueue = queue.get(message.guild.id);
  
  try {
      // 1. Получаем все треки из БД
      const dbSongs = await new Promise((resolve, reject) => {
          db.all(
              `SELECT url, title, added_by 
               FROM playlist_songs 
               WHERE guild_id = ? 
               AND url IS NOT NULL
               ORDER BY added_at ASC`,
              [message.guild.id],
              (err, rows) => err ? reject(err) : resolve(rows)
          );
      });

      if (!dbSongs.length) {
          return message.reply('🎶 Плейлист пуст! Добавьте треки через !add');
      }

      // 2. Создаем массив треков
      const songs = dbSongs.map(song => ({
          title: song.title,
          url: song.url,
          requestor: song.added_by
      }));

      // 3. Если очередь есть - добавляем все треки
      if (serverQueue) {
          serverQueue.songs.push(...songs);
          return message.reply(`🎵 Добавлено ${songs.length} треков в очередь!`);
      }

      // 4. Если очереди нет - создаем и добавляем все треки
      serverQueue = {
          textChannel: message.channel,
          voiceChannel: message.member.voice.channel,
          connection: null,
          songs: songs, // Все треки сразу
          player: createAudioPlayer(),
          playing: false
      };

      queue.set(message.guild.id, serverQueue);

      // 5. Подключаемся к каналу
      serverQueue.connection = joinVoiceChannel({
          channelId: serverQueue.voiceChannel.id,
          guildId: message.guild.id,
          adapterCreator: message.guild.voiceAdapterCreator
      });
      serverQueue.connection.subscribe(serverQueue.player);

      // 6. Запускаем воспроизведение
      playSong(message.guild, serverQueue.songs[0]);
      serverQueue.playing = true;

  } catch (error) {
      console.error('Playlist error:', error);
      message.reply('⚠️ Ошибка загрузки плейлиста');
  }
}

async function showPlaylist(message) {
  db.all(
    `SELECT * FROM playlist_songs WHERE guild_id = ? ORDER BY added_at ASC`,
    [message.guild.id],
    (err, songs) => {
      if (err) {
        console.error(err);
        return message.reply('❌ Ошибка при загрузке плейлиста!');
      }

      if (songs.length === 0) {
        return message.reply('❌ Плейлист сервера пуст!');
      }

      const embed = new EmbedBuilder()
        .setColor('FF0099')
        .setTitle(`Плейлист сервера (${songs.length} треков)`)
        .setDescription('Список треков в плейлисте сервера:');

      for (let i = 0; i < songs.length; i++) {
        const song = songs[i];
        const duration = converttime(song.duration);
        embed.addFields({
          name: `${i + 1}. ${song.title}`,
          value: `Длительность: ${duration} | Добавил: <@${song.added_by}>`
        });
      }

      message.channel.send({ embeds: [embed] });
    }
  );
}

async function removeFromPlaylist(message) {
  const args = message.content.split(' ').slice(1);
  const position = parseInt(args[0]);

  if (isNaN(position) || position < 1) {
    return message.reply('❌ Укажите корректный номер трека для удаления!');
  }

  db.get(
    `SELECT * FROM playlist_songs WHERE guild_id = ? ORDER BY added_at ASC LIMIT 1 OFFSET ?`,
    [message.guild.id, position - 1],
    (err, song) => {
      if (err) {
        console.error(err);
        return message.reply('❌ Ошибка при удалении из плейлиста!');
      }

      if (!song) {
        return message.reply('❌ Трек с таким номером не найден!');
      }

      db.run(
        `DELETE FROM playlist_songs WHERE id = ?`,
        [song.id],
        function(err) {
          if (err) {
            console.error(err);
            return message.reply('❌ Ошибка при удалении из плейлиста!');
          }
          message.reply(`🗑️ Трек **${song.title}** удален из плейлиста сервера!`);
        }
      );
    }
  );
}

process.on('SIGINT', () => {
  db.close();
  process.exit();
});