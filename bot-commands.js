const { Message, VoiceChannel } = require("discord.js");

async function execute(message, serverQueue) {
    const VoiceChannel = Message.member.VoiceChannel;
    if (!VoiceChannel) return Message.channel.send('You are not in the voice channel!');
    const permissions = VoiceChannel.permissionsFor(message.client.user);
    if (!permissions.has('CONNECT') || !permissions.has('SPEAK')) {
        return message.channel.send('I dont have permissions to join or speak in this voice channel');
    }
    const songInfo = await ytdl.getInfo(args[1]);
    const song = {
    title: songInfo.title,
    url: songInfo.video_url,
    };
    
    if (!serverQueue) {
    const queueConstruct = {
    textChannel: message.channel,
    voiceChannel: voiceChannel,
    connection: null,
    songs: [],
    volume: 5,
    playing: true,
    };
    queue.set(message.guild.id, queueConstruct);
    queueConstruct.songs.push(song);
    
    try {
    var connection = await voiceChannel.join();
    queueConstruct.connection = connection;
    play(message.guild, queueConstruct.songs[0]);
    } catch (err) {
    console.log(err);
    queue.delete(message.guild.id);
    return message.channel.send(err);
    }
    } else {
    serverQueue.songs.push(song);
    console.log(serverQueue.songs);
    return message.channel.send(`${song.title} has been added to the queue!`);
    }
}

function play(guild, song) {
    const serverQueue = queue.get(guild.id);

    if (!song) {
        serverQueue.voiceChannel.leave();
        queue.delete(guild.id);
        return;
    }

    const dispatcher = serverQueue.connection.playStream(ytdl(song.url))
 .on('end', () => {
 console.log('Music ended!');
 serverQueue.songs.shift();
 play(guild, serverQueue.songs[0]);
 })
 .on('error', error => {
 console.error(error);
 });
 dispatcher.setVolumeLogarithmic(serverQueue.volume / 5);
}