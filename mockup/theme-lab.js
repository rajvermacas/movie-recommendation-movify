/* Movify theme lab — judgement page for the living-theme engine.
   Classic script on purpose: double-click theme-lab.html from file:// and it works. */
(function () {
  'use strict';
  var E = window.ThemeEngine, I = E._internals;
  var $ = function (id) { return document.getElementById(id); };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function M(b, w, t, e, wo) { return { brightness: b, warmth: w, tension: t, energy: e, wonder: wo }; }
  /* mood vectors are hand-set per film (brightness, warmth, tension, energy, wonder);
     posterColors are curated dominants, refined live by posterPalette() when online. */
  var TITLES = [
    { id: 496243, title: 'Parasite', year: 2019, type: 'Film', genreIds: [35, 53, 18], genres: ['Comedy', 'Thriller', 'Drama'], poster: 'https://image.tmdb.org/t/p/w342/7IiTTgloJzvGI1TAYymCfbfl3vT.jpg', mood: M(.28, .45, .65, .55, .20), posterColors: ['#33544d', '#8fae7c', '#d8c690'], ratings: [8.5, 99], note: 'A housemaid’s scam that keeps turning darker and funnier at once.' },
    { id: 146233, title: 'Prisoners', year: 2013, type: 'Film', genreIds: [18, 53, 80], genres: ['Drama', 'Thriller', 'Crime'], poster: 'https://image.tmdb.org/t/p/w342/uhviyknTT5cEQXbn6vWIqfM4vGm.jpg', mood: M(.18, .20, .80, .35, .05), posterColors: ['#5a6b74', '#8a9ba8', '#4a4238'], ratings: [8.1, 81], note: 'Rain, winter light and a moral maze with no clean exit.' },
    { id: 694, title: 'The Shining', year: 1980, type: 'Film', genreIds: [27, 53], genres: ['Horror', 'Thriller'], poster: 'https://image.tmdb.org/t/p/w342/uAR0AWqhQL1hQa69UDEbb2rE5Wx.jpg', mood: M(.22, .42, .90, .40, .45), posterColors: ['#a63a2a', '#e0cda3', '#26355e'], ratings: [8.4, 83], note: 'The Overlook’s red corridors and endless hedge maze.' },
    { id: 313369, title: 'La La Land', year: 2016, type: 'Film', genreIds: [35, 18, 10749], genres: ['Comedy', 'Drama', 'Romance'], poster: 'https://image.tmdb.org/t/p/w342/uDO8zWDhfWwoFdKS4fzkUJt0Rf0.jpg', mood: M(.55, .70, .25, .60, .78), posterColors: ['#3a4a8c', '#e88bb8', '#f2c14e'], ratings: [8.0, 91], note: 'Twilight purple, streetlight gold and a love that misses.' },
    { id: 419430, title: 'Get Out', year: 2017, type: 'Film', genreIds: [9648, 53, 27], genres: ['Mystery', 'Thriller', 'Horror'], poster: 'https://image.tmdb.org/t/p/w342/tFXcEccSQMf3lfhfXKSU9iRBpa3.jpg', mood: M(.20, .35, .85, .50, .30), posterColors: ['#7a2e35', '#2a3a5e', '#c9b8a3'], ratings: [7.8, 98], note: 'Polite smiles over a trapdoor. The teacup scene chills.' },
    { id: 11036, title: 'The Notebook', year: 2004, type: 'Film', genreIds: [10749, 18], genres: ['Romance', 'Drama'], poster: 'https://image.tmdb.org/t/p/w342/rNzQyW4f8B8cQeg7Dgj3n6eT5k9.jpg', mood: M(.62, .80, .30, .30, .40), posterColors: ['#7fa3b8', '#e5b8a0', '#5e7a6b'], ratings: [7.8, 53], note: 'Rain, a worn notebook and an old love read aloud.' },
    { id: 9502, title: 'Kung Fu Panda', year: 2008, type: 'Film', genreIds: [28, 16, 35, 10751], genres: ['Action', 'Animation', 'Comedy', 'Family'], poster: 'https://image.tmdb.org/t/p/w342/wWt4JYXTg5Wr3xBW2phBrMKgp3x.jpg', mood: M(.70, .60, .50, .90, .35), posterColors: ['#d97b29', '#3a7ca5', '#7ac74f'], ratings: [7.6, 87], note: 'Jade-green valleys, peach blossoms and pratfalls.' },
    { id: 120467, title: 'The Grand Budapest Hotel', year: 2014, type: 'Film', genreIds: [35, 18], genres: ['Comedy', 'Drama'], poster: 'https://image.tmdb.org/t/p/w342/eWdyYQreja6JGCzqHWXpWHDrrPo.jpg', mood: M(.68, .75, .30, .55, .55), posterColors: ['#e8a2b8', '#c95d7a', '#7a3b4f'], ratings: [8.1, 92], note: 'Powder-pink pastry-box precision with a melancholy core.' },
    { id: 129, title: 'Spirited Away', year: 2001, type: 'Film', genreIds: [16, 10751, 14, 12], genres: ['Animation', 'Family', 'Fantasy', 'Adventure'], poster: 'https://image.tmdb.org/t/p/w342/jUo8cNmU400WtZiJss45HNXlQ2e.jpg', mood: M(.50, .50, .35, .50, .92), posterColors: ['#c94f6d', '#3a6ea5', '#e8d8a0'], ratings: [8.6, 97], note: 'A bathhouse of spirits, lanterns and borrowed names.' },
    { id: 335984, title: 'Blade Runner 2049', year: 2017, type: 'Film', genreIds: [878, 18], genres: ['Science Fiction', 'Drama'], poster: 'https://image.tmdb.org/t/p/w342/gajva2L0rPYkEWjzgFlBXCAVBE5.jpg', mood: M(.30, .55, .60, .45, .72), posterColors: ['#d97b29', '#2e6b7a', '#c9552e'], ratings: [8.0, 88], note: 'Orange smog over teal rain. Loneliness with a pulse.' },
    { id: 122, title: 'The Lord of the Rings: The Return of the King', year: 2003, type: 'Film', genreIds: [12, 14, 28], genres: ['Adventure', 'Fantasy', 'Action'], poster: 'https://image.tmdb.org/t/p/w342/rCzpDGLbOoPwLjy3OAm5NUPOTrC.jpg', mood: M(.38, .55, .55, .70, .86), posterColors: ['#5e7a3a', '#c9a227', '#3a4a5e'], ratings: [9.0, 93], note: 'Green hills, gold light and the long road home.' },
    { id: 70523, title: 'Dark', year: 2017, type: 'Series', genreIds: [80, 18, 10765, 9648], genres: ['Crime', 'Drama', 'Sci-Fi & Fantasy', 'Mystery'], poster: 'https://image.tmdb.org/t/p/w342/wiiyc3m6HKaQhFBYeuM7ySCNQsG.jpg', mood: M(.15, .25, .75, .40, .66), posterColors: ['#2a3a4a', '#c9a227', '#5e2a3a'], ratings: [8.7, 95], note: 'Caves, clocks and a family tree that eats itself.' },
    { id: 157336, title: 'Interstellar', year: 2014, type: 'Film', genreIds: [12, 18, 878], genres: ['Adventure', 'Drama', 'Science Fiction'], poster: 'https://image.tmdb.org/t/p/w342/yQvGrMoipbRoddT0ZR8tPoR7NfX.jpg', mood: M(.25, .35, .50, .55, .92), posterColors: ['#1a2a4a', '#c9a86a', '#e8e0c8'], ratings: [8.7, 73], note: 'Ice-white endurance, amber cornfields, a black hole’s ring.' },
    { id: 603, title: 'The Matrix', year: 1999, type: 'Film', genreIds: [28, 878], genres: ['Action', 'Science Fiction'], poster: 'https://image.tmdb.org/t/p/w342/dXNAPwY7VrqMAo51EKhhCJfaGb5.jpg', mood: M(.18, .30, .85, .80, .50), posterColors: ['#2e8b4a', '#0d2818', '#7ac74f'], ratings: [8.7, 83], note: 'Green code rain over a cold, chrome city.' },
    { id: 238, title: 'The Godfather', year: 1972, type: 'Film', genreIds: [18, 80], genres: ['Drama', 'Crime'], poster: 'https://image.tmdb.org/t/p/w342/3bhkrj58Vtu7enYsRolD1fZdja1.jpg', mood: M(.16, .68, .70, .30, .08), posterColors: ['#a63a2a', '#d8d0c0', '#4a3520'], ratings: [9.2, 97], note: 'Candlelit rooms, a rose, and quiet menace.' },
    { id: 1396, title: 'Breaking Bad', year: 2008, type: 'Series', genreIds: [18, 80], genres: ['Drama', 'Crime'], poster: 'https://image.tmdb.org/t/p/w342/anFx9aTOOYqgS3v7x3R84Kz67ly.jpg', mood: M(.30, .48, .72, .58, .22), posterColors: ['#2e7a4a', '#12261a', '#c9d6a8'], ratings: [9.5, 96], note: 'Desert bleach, RV sun and a slow moral acid bath.' },
    { id: 87108, title: 'Chernobyl', year: 2019, type: 'Series', genreIds: [18], genres: ['Drama'], poster: 'https://image.tmdb.org/t/p/w342/hlLXt2tOPT6RRnjiUmoxyG1LTFi.jpg', mood: M(.22, .35, .75, .25, .05), posterColors: ['#6b7a5e', '#3a3f35', '#c9c2a8'], ratings: [9.3, 96], note: 'Grey-green concrete, ash air and a bill that comes due.' },
    { id: 372058, title: 'Your Name.', year: 2016, type: 'Film', genreIds: [16, 10749, 18], genres: ['Animation', 'Romance', 'Drama'], poster: 'https://image.tmdb.org/t/p/w342/vfJFJPepRKapMd5G2ro7klIRysq.jpg', mood: M(.60, .50, .30, .60, .96), posterColors: ['#3a6ea5', '#e88bb8', '#f2a65e'], ratings: [8.4, 98], note: 'Comet skies over Tokyo and a town that time forgot.' },
    { id: 244786, title: 'Whiplash', year: 2014, type: 'Film', genreIds: [18, 10402, 53], genres: ['Drama', 'Music', 'Thriller'], poster: 'https://image.tmdb.org/t/p/w342/7fn624j5lj3xTme2SgiLCeuedmO.jpg', mood: M(.25, .60, .86, .96, .14), posterColors: ['#c9a227', '#2a2a3a', '#a63a2a'], ratings: [8.5, 94], note: 'Sweat, brass and a tempo that draws blood.' },
    { id: 1417, title: 'Pan’s Labyrinth', year: 2006, type: 'Film', genreIds: [14, 18, 10752], genres: ['Fantasy', 'Drama', 'War'], poster: 'https://image.tmdb.org/t/p/w342/khBQ6nN5FLfg9XgPXIZDkABJjqo.jpg', mood: M(.20, .50, .62, .40, .86), posterColors: ['#5e7a6b', '#c9a86a', '#2e4a3a'], ratings: [8.2, 95], note: 'Moonlit stone, a faun, and a war bleeding through the fairy tale.' },
    { id: 76341, title: 'Mad Max: Fury Road', year: 2015, type: 'Film', genreIds: [28, 12, 878], genres: ['Action', 'Adventure', 'Science Fiction'], poster: 'https://image.tmdb.org/t/p/w342/ulcAi4dKpAjHwYGS08vNyx9H6I9.jpg', mood: M(.45, .95, .80, 1.0, .30), posterColors: ['#e07b2a', '#c9552e', '#5e3a22'], ratings: [8.1, 97], note: 'Rust-orange sandstorm at full throttle, all the way home.' },
    { id: 857, title: 'Saving Private Ryan', year: 1998, type: 'Film', genreIds: [10752, 18, 36], genres: ['War', 'Drama', 'History'], poster: 'https://image.tmdb.org/t/p/w342/uqx37cS8cpHg8U35f9U5IBlrCV3.jpg', mood: M(.40, .74, .78, .55, .04), posterColors: ['#8a7a52', '#d3c49c', '#54503e'], ratings: [8.6, 94], note: 'Desaturated surf, earth and grass over Normandy.' },
    { id: 354912, title: 'Coco', year: 2017, type: 'Film', genreIds: [10751, 16, 10402, 12], genres: ['Family', 'Animation', 'Music', 'Adventure'], poster: 'https://image.tmdb.org/t/p/w342/6Ryitt95xrO8KXuqRGm1fUuNwqF.jpg', mood: M(.30, .90, .40, .85, .82), posterColors: ['#e8641b', '#7b2d8e', '#f2b705'], ratings: [8.4, 97], note: 'Marigold bridges, guitar gold and a violet city of the dead.' },
    { id: 429, title: 'The Good, the Bad and the Ugly', year: 1966, type: 'Film', genreIds: [37], genres: ['Western'], poster: 'https://image.tmdb.org/t/p/w342/bX2xnavhMYjWDoZp1VM6VnU1xwe.jpg', mood: M(.45, .90, .50, .50, .20), posterColors: ['#e0a83a', '#9c5a2e', '#3a5e6b'], ratings: [8.8, 97], note: 'Heat-haze amber, poncho dust and a long stare-down.' },
    { id: 346648, title: 'Paddington 2', year: 2017, type: 'Film', genreIds: [12, 35, 10751], genres: ['Adventure', 'Comedy', 'Family'], poster: 'https://image.tmdb.org/t/p/w342/1OJ9vkD5xPt3skC6KguyXAgagRZ.jpg', mood: M(.75, .75, .15, .65, .40), posterColors: ['#c9552e', '#3a6ea5', '#e8c39a'], ratings: [7.8, 99], note: 'Marmalade kindness in a red hat and duffle blue.' },
    { id: 20453, title: '3 Idiots', year: 2009, type: 'Film', genreIds: [18, 35], genres: ['Drama', 'Comedy'], poster: 'https://image.tmdb.org/t/p/w342/66A9MqXOyVFCssoloscw79z8Tew.jpg', mood: M(.70, .70, .25, .72, .30), posterColors: ['#3a7ca5', '#f2c14e', '#e8641b'], ratings: [8.4, 88], note: 'Campus blue, sunshine yellow and one honest heart.' },
    { id: 13, title: 'Forrest Gump', year: 1994, type: 'Film', genreIds: [35, 18, 10749], genres: ['Comedy', 'Drama', 'Romance'], poster: 'https://image.tmdb.org/t/p/w342/Cw4hIUIAmSYfK9QfaUW5igp9La.jpg', mood: M(.65, .62, .20, .38, .30), posterColors: ['#7fa3b8', '#e8d8a0', '#5e7a4f'], ratings: [8.8, 71], note: 'Feather-white sky, Alabama green and a life drifting by.' },
    { id: 360814, title: 'Dangal', year: 2016, type: 'Film', genreIds: [18, 10751, 35], genres: ['Drama', 'Family', 'Comedy'], poster: 'https://image.tmdb.org/t/p/w342/cJRPOLEexI7qp2DKtFfCh7YaaUG.jpg', mood: M(.62, .78, .38, .68, .16), posterColors: ['#c9552e', '#e8a83a', '#7a2e1a'], ratings: [8.3, 98], note: 'Clay-pit ochre, wheat gold and a father’s stubborn hope.' },
    { id: 745, title: 'The Sixth Sense', year: 1999, type: 'Film', genreIds: [9648, 53, 18], genres: ['Mystery', 'Thriller', 'Drama'], poster: 'https://image.tmdb.org/t/p/w342/vOyfUXNFSnaTk7Vk5AjpsKTUWsu.jpg', mood: M(.20, .30, .82, .32, .36), posterColors: ['#3a4a5e', '#a63a2a', '#c9c2a8'], ratings: [8.2, 86], note: 'Cold blue-grey rooms where someone is always just out of frame.' },
    { id: 530915, title: '1917', year: 2019, type: 'Film', genreIds: [10752, 18, 36], genres: ['War', 'Drama', 'History'], poster: 'https://image.tmdb.org/t/p/w342/iZf0KyrE25z1sage4SYFLCCrMi9.jpg', mood: M(.24, .46, .88, .68, .22), posterColors: ['#46523e', '#9a8a68', '#2e3a30'], ratings: [8.2, 89], note: 'One dawn patrol through mud, blossom and burning farms.' }
  ];
  TITLES.push(
    { id: 1668, title: 'Friends', year: 1994, type: 'Series', genreIds: [35], genres: ['Comedy'], poster: 'https://image.tmdb.org/t/p/w342/2koX1xLkpTQM4IZebYvKysFW1Nh.jpg', mood: M(.82, .70, .15, .72, .20), posterColors: ['#d94f70', '#7a6ab8', '#f2b705'], ratings: [8.9, 81], note: 'New York sunshine, a purple door and coffee on tap.' },
    { id: 19404, title: 'Dilwale Dulhania Le Jayenge', year: 1995, type: 'Film', genreIds: [35, 18, 10749], genres: ['Comedy', 'Drama', 'Romance'], poster: 'https://image.tmdb.org/t/p/w342/lfRkUr7DYdHldAqi3PwdQGBRBPM.jpg', mood: M(.66, .86, .26, .62, .52), posterColors: ['#e88bb8', '#f2a65e', '#7ac74f'], ratings: [8.0, 85], note: 'Mustard fields, Swiss valleys and a train that waits.' }
  );
  /* round-2 additions: vibes with no example yet (generated placeholder posters) */
  TITLES.push(
    { id: 807, title: 'Se7en', year: 1995, type: 'Film', genreIds: [9648, 80, 53], genres: ['Mystery', 'Crime', 'Thriller'], poster: null, mood: M(.14, .25, .85, .40, .15), posterColors: ['#3a4a44', '#8a9a8c', '#c9b458'], ratings: [8.6, 82], note: 'Rain, two detectives and a sermon in seven parts.' },
    { id: 278, title: 'The Shawshank Redemption', year: 1994, type: 'Film', genreIds: [18], genres: ['Drama'], poster: null, mood: M(.42, .62, .45, .35, .35), posterColors: ['#5e7a8a', '#d8c9a8', '#8a6a4a'], ratings: [9.3, 91], note: 'Stone walls, a library, and hope kept in a rock hammer.' },
    { id: 458156, title: 'John Wick', year: 2014, type: 'Film', genreIds: [28, 53], genres: ['Action', 'Thriller'], poster: null, mood: M(.20, .35, .80, .85, .35), posterColors: ['#2e1a3a', '#c94f8c', '#3ad6c9'], ratings: [7.4, 86], note: 'Neon rain, a suit, and a debt collected in full.' },
    { id: 153, title: 'Lost in Translation', year: 2003, type: 'Film', genreIds: [35, 10749, 18], genres: ['Comedy', 'Romance', 'Drama'], poster: null, mood: M(.38, .65, .30, .35, .55), posterColors: ['#e8a2b8', '#3a3a6b', '#f2c14e'], ratings: [7.7, 95], note: 'Two insomniacs, pink neon and a whisper in a hotel bar.' },
    { id: 27205, title: 'Inception', year: 2010, type: 'Film', genreIds: [28, 878, 12], genres: ['Action', 'Science Fiction', 'Adventure'], poster: null, mood: M(.24, .30, .70, .65, .80), posterColors: ['#1a2a4a', '#7ab8d9', '#e8e0c8'], ratings: [8.8, 87], note: 'Dreams folded inside dreams, built like architecture.' },
    { id: 38, title: 'Eternal Sunshine of the Spotless Mind', year: 2004, type: 'Film', genreIds: [10749, 878, 18], genres: ['Romance', 'Science Fiction', 'Drama'], poster: null, mood: M(.40, .50, .45, .40, .75), posterColors: ['#7ab8a8', '#e8d8a0', '#c94f7a'], ratings: [8.3, 93], note: 'A beach house erased memory by memory, tenderly.' },
    { id: 210577, title: 'Gone Girl', year: 2014, type: 'Film', genreIds: [53, 9648, 18], genres: ['Thriller', 'Mystery', 'Drama'], poster: null, mood: M(.26, .40, .75, .50, .30), posterColors: ['#4a5a6b', '#c9bd9a', '#a63a4a'], ratings: [8.1, 88], note: 'A marriage staged like a true-crime show, cooler than ice.' },
    { id: 447332, title: 'A Quiet Place', year: 2018, type: 'Film', genreIds: [27, 53, 18], genres: ['Horror', 'Thriller', 'Drama'], poster: null, mood: M(.30, .50, .70, .45, .15), posterColors: ['#5e6b52', '#c9bd9a', '#333f36'], ratings: [7.5, 96], note: 'Barefoot silence on a farm where sound is death.' },
    { id: 900101, title: 'Legends of the Fall', year: 1994, type: 'Film', genreIds: [18, 10749], genres: ['Drama', 'Romance'], poster: null, mood: M(.50, .75, .45, .55, .35), posterColors: ['#c9a86a', '#8a5a3a', '#5e7a6b'], ratings: [7.8, 66], note: 'Three brothers, Montana grass and a war that comes home.' },
    { id: 900102, title: 'Django Unchained', year: 2012, type: 'Film', genreIds: [37, 18], genres: ['Western', 'Drama'], poster: null, mood: M(.44, .80, .55, .60, .20), posterColors: ['#8a4a2e', '#d8b98a', '#3a3a3a'], ratings: [8.5, 87], note: 'A freed slave, a bounty hunter and a plantation of horrors.' },
    { id: 900103, title: 'The Revenant', year: 2015, type: 'Film', genreIds: [37, 12, 18], genres: ['Western', 'Adventure', 'Drama'], poster: null, mood: M(.34, .60, .75, .70, .15), posterColors: ['#c9d8dd', '#5e7a8a', '#8a6a4a'], ratings: [8.0, 78], note: 'Cold rivers, bear country and a man who refuses to die.' },
    { id: 900104, title: 'Into the Wild', year: 2007, type: 'Film', genreIds: [12, 18], genres: ['Adventure', 'Drama'], poster: null, mood: M(.58, .70, .30, .60, .50), posterColors: ['#7a9a6b', '#d8c98a', '#b85a3a'], ratings: [8.1, 83], note: 'Alaska light, a bus in the wild and a life traded for freedom.' }
  );
  /* lead vibe + supports per title, and mood rechecks against what people remember */
  var VIBE_BY_TITLE = {
    496243: ['dark-comedy', ['heist', .6]], 146233: ['psychological', ['claustrophobic', .5]],
    694: ['supernatural', ['psychological', .5]], 313369: ['bittersweet', ['romantic', .6]],
    419430: ['claustrophobic', ['psychological', .6]], 11036: ['romantic', ['tearjerker', .6]],
    9502: ['martial-arts', ['whimsical', .6]], 120467: ['whimsical', ['nostalgic', .5]],
    129: ['supernatural', ['whimsical', .6]], 335984: ['dystopian', ['bittersweet', .5]],
    122: ['epic', ['supernatural', .5]], 70523: ['time-travel', ['mystery', .6]],
    157336: ['mind-blowing', ['space', .7], ['tearjerker', .5]], 603: ['cyberpunk', ['mind-bending', .6]],
    238: ['organized-crime', ['slow-burn', .4]], 1396: ['crime', ['slow-burn', .5]],
    87108: ['dystopian', ['psychological', .4]], 372058: ['bittersweet', ['love', .6]],
    244786: ['psychological', ['slow-burn', .4]], 1417: ['folk-horror', ['supernatural', .6]],
    76341: ['revenge', ['epic', .5]], 857: ['survival', ['epic', .5]],
    354912: ['feel-good', ['love', .5]], 429: ['survival', ['epic', .6]],
    346648: ['feel-good', ['love', .4]], 20453: ['coming-of-age', ['feel-good', .5]],
    13: ['nostalgic', ['bittersweet', .5]], 360814: ['martial-arts', ['nostalgic', .4]],
    530915: ['survival', ['claustrophobic', .6]], 745: ['mystery', ['supernatural', .6]],
    1668: ['satire', ['feel-good', .5]], 19404: ['love', ['romantic', .6]],
    807: ['crime', ['mystery', .7]], 278: ['tearjerker', ['slow-burn', .5], ['courtroom', .3]],
    458156: ['neon-noir', ['revenge', .6]], 153: ['sexy', ['romantic', .7]],
    27205: ['mind-bending', ['time-travel', .6]], 38: ['mind-bending', ['romantic', .6]],
    210577: ['psychological', ['sexy', .6], ['slow-burn', .4]], 447332: ['survival', ['claustrophobic', .6], ['slasher', .5]],
    900101: ['wild', ['romantic', .6]], 900102: ['wild', ['revenge', .5]],
    900103: ['wild', ['survival', .6]], 900104: ['wild', ['coming-of-age', .5]]
  };
  var MOOD_OVERRIDE = {
    129: M(.30, .35, .35, .50, .95), 313369: M(.36, .48, .28, .62, .80),
    9502: M(.74, .58, .48, .92, .35), 146233: M(.20, .28, .82, .35, .08),
    70523: M(.16, .30, .72, .42, .65), 87108: M(.52, .42, .68, .28, .05),
    429: M(.52, .88, .50, .50, .18), 120467: M(.70, .72, .32, .58, .55),
    694: M(.20, .38, .90, .40, .45)
  };
  TITLES.forEach(function (t, i) {
    t.index = i;
    t.slug = t.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (MOOD_OVERRIDE[t.id]) t.mood = MOOD_OVERRIDE[t.id];
    t.moodVec = t.mood;
    var vb = VIBE_BY_TITLE[t.id] || [];
    t.vibes = vb.map(function (x, xi) { return Array.isArray(x) ? { id: x[0], strength: x[1] } : { id: x, strength: xi === 0 ? 1 : 0.6 }; });
  });

  var SIG_PHRASE = {
    'heartbeat': 'a slow heartbeat light with a heavy vignette', 'scan-grid': 'a scanning light over a fine grid',
    'scan-heartbeat': 'a scanning grid that pulses like a heartbeat', 'bloom': 'a soft bloom of light',
    'bloom-fireflies': 'bloom light with drifting fireflies', 'bloom-gloss': 'warm bloom under a toy-like gloss',
    'bloom-ash': 'bloom light through drifting ash', 'blinds': 'light falling through blinds',
    'blinds-bounce': 'light through blinds, with a bouncy, mischievous blob', 'bounce': 'a bouncy, elastic blob',
    'bounce-soft': 'a gentle bounce with soft, breathy light', 'fireflies': 'iridescence and slow fireflies',
    'ash-drift': 'drifting ash and a low, grey sky of light', 'ash-engraved': 'ash over an engraved, etched texture',
    'ripples': 'ripples spreading in rhythm', 'ripples-gloss': 'ripples under a glossy sheen',
    'fog': 'slow fog with nowhere sharp to stand', 'fog-pulse': 'fog that tightens in pulses',
    'streaks': 'sharp light streaks at speed', 'streaks-scan': 'streaks crossed by a scanning grid',
    'gloss': 'toy-like gloss and rounded highlights', 'gloss-fireflies': 'gloss with fireflies in the corners',
    'heat-shimmer': 'heat shimmer over dusty light', 'shimmer-soft': 'shimmering heat, softened to an elegy',
    'paper-grain': 'paper grain and a documentary flatness', 'engraved': 'an engraved, printed texture',
    'pulse': 'a quiet, insistent pulse', 'soft-breath': 'soft, breathing light',
    'trail-light': 'light that follows like a trail', 'trail-fireflies': 'a firefly trail through the dark',
    'warm-dots': 'warm dots of bokeh light'
  };
  var PLAY_GENRES = [28, 12, 16, 35, 80, 18, 10751, 14, 36, 27, 10402, 9648, 10749, 878, 53, 10752, 37];
  var MOOD_KEYS = [['brightness', 'Brightness'], ['warmth', 'Warmth'], ['tension', 'Tension'], ['energy', 'Energy'], ['wonder', 'Wonder']];

  var params = new URLSearchParams(location.search);
  var state = {
    sel: 0, mode: 'title', view: 'stage',
    strength: params.get('strength') || 'balanced',
    touch: params.get('touch') != null ? clamp(parseFloat(params.get('touch')) / 100, 0, 1) : 0.6,
    playGenres: [35, 80], playMood: M(.42, .55, .55, .65, .4), playVibes: [], vibeFocus: params.get('vibe'),
    liveColors: {}, themeCache: {}
  };

  var stageEl = $('stage'), globeEl = $('globe');
  var blobCv = $('blobCv'), dustCv = $('dustCv');
  var bctx = blobCv.getContext('2d'), dctx = dustCv.getContext('2d');
  var stageW = 900, stageH = 700, dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  var curTheme = null, trans = null, blobT = 0, curParticleMode = null;
  var fpsFrames = 0, fpsStart = performance.now(), fpsValue = 0;
  var particles = [], particleSig = '', particleN = 0;
  var rotY = 0, targetRotY = 0, velY = 0, zoom = 1, lastInteract = 0;
  var stillMode = params.get('still') === '1';
  var OFFSETS = [-4, -3, -2, -1, 0, 1, 2, 3];
  var slotEls = [], slotTitleIdx = [];

  function slugIndex(s) {
    if (!s) return -1;
    if (/^\d+$/.test(s)) { var byId = TITLES.findIndex(function (t) { return String(t.id) === s || t.index === Number(s); }); if (byId >= 0) return byId; }
    return TITLES.findIndex(function (t) { return t.slug === s; });
  }
  function posterColorsOf(t) { return state.liveColors[t.id] || t.posterColors; }
  function vibesForTitle(t) {
    if (!state.vibeFocus) return t.vibes;
    var rest = t.vibes.filter(function (x) { return x.id !== state.vibeFocus; }).slice(0, 2);
    return [{ id: state.vibeFocus, strength: 1 }].concat(rest);
  }
  function themeForTitle(t) {
    var key = t.id + '|' + state.strength + '|' + state.touch + '|' + (state.vibeFocus || '');
    if (!state.themeCache[key]) {
      /* in vibe view the lead vibe owns the look: poster pull is halved, genre only tints */
      var touch = state.vibeFocus ? state.touch * 0.55 : state.touch;
      state.themeCache[key] = E.themeFor({ genreIds: t.genreIds, vibes: vibesForTitle(t), mood: t.moodVec, posterColors: posterColorsOf(t), posterTouch: touch, strength: state.strength });
    }
    return state.themeCache[key];
  }
  function themeForPlay() {
    var t = TITLES[state.sel];
    return E.themeFor({ genreIds: state.playGenres.length ? state.playGenres : [18], vibes: state.playVibes, mood: state.playMood, posterColors: posterColorsOf(t), posterTouch: state.touch, strength: state.strength });
  }
  function currentTargetTheme() { return state.mode === 'play' ? themeForPlay() : themeForTitle(TITLES[state.sel]); }

  function vibeLabelOf(id) { var v = window.ThemeVibes && ThemeVibes.VIBES[id]; return v ? v.label : id; }
  function whyHTML(t, theme) {
    var g = t.genres.join(' + ');
    var char = theme.pairName ? theme.pairName : theme.moodLabel;
    var sig = SIG_PHRASE[theme.signature] || 'its own quiet light';
    var vibePart = '';
    if (theme.vibes && theme.vibes.length) {
      vibePart = '<em>' + vibeLabelOf(theme.vibes[0].id) + '</em>';
      if (theme.vibes[1]) vibePart += ' + ' + vibeLabelOf(theme.vibes[1].id);
      if (theme.vibes[2]) vibePart += ' + ' + vibeLabelOf(theme.vibes[2].id);
      vibePart += ' — ';
    }
    return vibePart + '<em>' + g + '</em>, ' + char + ': ' + theme.look + ' — ' + sig + '.';
  }
  function whyText(t, theme) {
    var char = theme.pairName || theme.moodLabel;
    return t.genres.join(' + ') + ', ' + char + ': ' + theme.look + '.';
  }

  var CSSMAP = { bg1: '--bg1', bg2: '--bg2', bg3: '--bg3', ink: '--ink', muted: '--muted', faint: '--faint',
    glass: '--glass', glassStrong: '--glass-strong', line: '--line', accent: '--accent', accentText: '--accent-text',
    onAccent: '--on-accent', accent2: '--accent2', blobA: '--blob-a', blobB: '--blob-b', blobC: '--blob-c',
    glow: '--glow', particle: '--particle', chip: '--chip', chipInk: '--chip-ink' };
  function applyTheme(theme) {
    var st = stageEl.style;
    for (var k in CSSMAP) st.setProperty(CSSMAP[k], theme[k]);
    /* duotone gradients hold the second colour longer so hues meet in a narrower band, not mud */
    stageEl.style.backgroundImage = theme.duotone
      ? 'linear-gradient(155deg,' + theme.bg1 + ' 0%,' + theme.bg2 + ' 38%,' + theme.bg3 + ' 100%)'
      : 'linear-gradient(155deg,' + theme.bg1 + ' 0%,' + theme.bg2 + ' 48%,' + theme.bg3 + ' 100%)';
    var pat = $('patternOv');
    var effDef = theme.effect && window.ThemeVibes ? ThemeVibes.EFFECTS[theme.effect] : null;
    var patName = effDef && effDef.pattern ? effDef.pattern : theme.signature;
    pat.className = 'on pat-' + patName;
    pat.style.transform = patName === 'grid-bend' ? 'rotate(-2.5deg) scale(1.18)' : '';
    pat.style.setProperty('--pat-i', theme.patternIntensity.toFixed(2));
    $('scanOv').className = patName === 'scan-grid' ? 'on' : '';
    curParticleMode = effDef ? effDef.particles : null;
    $('vignetteOv').style.opacity = theme.vignette.toFixed(2);
    $('grainOv').style.opacity = (theme.grain * 0.55).toFixed(2);
    curTheme = theme;
    if (theme.particleCount !== particleN || theme.signature !== particleSig) seedParticles(theme);
    if (threeOK && renderer3) pushTheme3D(theme);
  }
  function inkSafeBlend(from, to, e) {
    var blended = E.blend(from, to, e);
    var bg2r = I.oklchToRgb255(I.parseColor(blended.bg2).o);
    var gl = I.parseColor(blended.glassStrong);
    var eff = I.compositeRgb(I.oklchToRgb255(gl.o), gl.a, bg2r);
    ['ink', 'muted', 'faint', 'accentText'].forEach(function (k) {
      function cr(th) { var p = I.parseColor(th[k]); return I.contrastOfRgb(I.compositeRgb(I.oklchToRgb255(p.o), p.a, eff), eff); }
      var src = cr(to) >= cr(from) ? to[k] : from[k];
      /* neither endpoint may pass mid-blend: push lightness outward until it does */
      var p0 = I.parseColor(src), o = { l: p0.o.l, c: p0.o.c, h: p0.o.h }, a = p0.a;
      var dir = o.l > 0.5 ? 1 : -1, guard = 0;
      while (guard++ < 40) {
        var cur = I.contrastOfRgb(I.compositeRgb(I.oklchToRgb255(o), a, eff), eff);
        if (cur >= 4.8) break;
        if (a < 0.96 && (k === 'muted' || k === 'faint')) a = Math.min(0.96, a + 0.04);
        else o.l = clamp(o.l + dir * 0.03, 0.06, 0.99);
      }
      blended[k] = I.cssOf(o, a);
    });
    return blended;
  }
  function transitionTo(theme, dur) {
    if (reduced || dur === 0 || !curTheme) { trans = null; applyTheme(theme); return; }
    trans = { from: curTheme, to: theme, start: performance.now(), dur: dur || 900 };
  }

  function seedParticles(theme) {
    particleN = theme.particleCount; particleSig = theme.signature;
    particles = [];
    for (var i = 0; i < particleN; i++) {
      particles.push({
        x: Math.random() * stageW, y: Math.random() * stageH,
        s: 0.6 + Math.random() * 1.9, ph: Math.random() * 6.28,
        sp: 0.4 + Math.random() * 1.1, alt: i % 3 === 0
      });
    }
  }
  function rgbaColor(hex, a) {
    var p = I.parseColor(hex), c = I.oklchToRgb255(p.o);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  }
  function drawBlob(now, dt) {
    var theme = curTheme; if (!theme) return;
    var w = blobCv.width / dpr, h = blobCv.height / dpr;
    bctx.clearRect(0, 0, w, h);
    if (!reduced) blobT += dt * theme.blobSpeed;
    var t = blobT, sig = theme.signature;
    var cx = w * 0.38, cy = h * 0.47;
    var R = Math.min(w, h) * 0.205 * (0.9 + zoom * 0.1);
    var amp = theme.blobAmp;
    /* glow halo */
    var gr = bctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 2.5);
    gr.addColorStop(0, rgbaColor(theme.glow, 0.55 * theme.glowI));
    gr.addColorStop(1, rgbaColor(theme.glow, 0));
    bctx.fillStyle = gr; bctx.fillRect(0, 0, w, h);
    /* floor shadow */
    var sh = bctx.createRadialGradient(cx, cy + R * 1.28, 4, cx, cy + R * 1.28, R * 0.95);
    sh.addColorStop(0, 'rgba(0,0,0,0.26)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
    bctx.fillStyle = sh;
    bctx.save(); bctx.translate(cx, cy + R * 1.28); bctx.scale(1, 0.30); bctx.translate(-cx, -(cy + R * 1.28));
    bctx.beginPath(); bctx.arc(cx, cy + R * 1.28, R * 0.95, 0, 6.29); bctx.fill(); bctx.restore();

    var pulse = 1, squashY = 1;
    if (sig.indexOf('heartbeat') > -1 || sig === 'pulse') pulse = 1 + 0.035 * Math.pow(Math.max(Math.sin(t * 1.7), 0), 3) * (sig === 'pulse' ? 0.7 : 1);
    if (sig.indexOf('bounce') > -1 || sig === 'bounce') { squashY = 1 + 0.05 * Math.sin(t * 2.6); pulse = 1 - 0.02 * Math.sin(t * 2.6); }
    var driftA = t * 0.22 * theme.drift;

    function blobPath(scale) {
      bctx.beginPath();
      var steps = 72;
      for (var i = 0; i <= steps; i++) {
        var a = (i / steps) * Math.PI * 2;
        var r = R * scale * pulse * (1
          + amp * 0.034 * Math.sin(3 * a + t * 1.25)
          + amp * 0.020 * Math.sin(5 * a - t * 0.9 + 1.7)
          + amp * 0.012 * Math.sin(8 * a + t * 0.6));
        var x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r * squashY;
        if (i === 0) bctx.moveTo(x, y); else bctx.lineTo(x, y);
      }
      bctx.closePath();
    }
    /* ripples behind blob for music signatures */
    if (sig.indexOf('ripples') > -1) {
      for (var r2 = 0; r2 < 3; r2++) {
        var rr = R * (1.25 + ((t * 0.35 + r2 * 0.33) % 1) * 0.9);
        bctx.beginPath(); bctx.arc(cx, cy, rr, 0, 6.29);
        bctx.strokeStyle = rgbaColor(theme.particle, 0.20 * (1 - ((t * 0.35 + r2 * 0.33) % 1)));
        bctx.lineWidth = 2; bctx.stroke();
      }
    }
    var grad = bctx.createLinearGradient(cx - R, cy - R, cx + R * 0.9, cy + R);
    var midO = I.parseColor(theme.blobA).o, midP = I.parseColor(theme.blobB).o;
    var midHex = '#' + I.oklchToRgb255({ l: lerp(midO.l, midP.l, 0.6), c: lerp(midO.c, midP.c, 0.6), h: midO.h + ((((midP.h - midO.h + 540) % 360) - 180) * 0.6) }).map(function (v) { var s = v.toString(16); return s.length < 2 ? '0' + s : s; }).join('');
    grad.addColorStop(0, theme.blobA); grad.addColorStop(0.55, midHex); grad.addColorStop(1, theme.blobA);
    blobPath(1); bctx.fillStyle = grad; bctx.fill();
    /* accent pocket */
    bctx.save(); blobPath(1); bctx.clip();
    var pocket = bctx.createRadialGradient(cx + R * 0.45 * Math.cos(driftA), cy - R * 0.55, 2, cx + R * 0.45 * Math.cos(driftA), cy - R * 0.55, R * 0.5);
    pocket.addColorStop(0, rgbaColor(theme.blobC, 0.3)); pocket.addColorStop(1, rgbaColor(theme.blobC, 0));
    bctx.fillStyle = pocket; bctx.fillRect(cx - R * 1.6, cy - R * 1.6, R * 3.2, R * 3.2);
    /* top gloss */
    var gloss = bctx.createRadialGradient(cx - R * 0.38, cy - R * 0.52, 2, cx - R * 0.38, cy - R * 0.52, R * 0.7);
    gloss.addColorStop(0, 'rgba(255,255,255,0.30)'); gloss.addColorStop(1, 'rgba(255,255,255,0)');
    bctx.fillStyle = gloss; bctx.fillRect(cx - R * 1.6, cy - R * 1.6, R * 3.2, R * 3.2);
    /* soft inner shade at base + gentle edge falloff for sphere volume */
    var shade = bctx.createLinearGradient(0, cy - R * 0.2, 0, cy + R * 1.2);
    shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,0.20)');
    bctx.fillStyle = shade; bctx.fillRect(cx - R * 1.6, cy - R * 1.6, R * 3.2, R * 3.2);
    var edge = bctx.createRadialGradient(cx, cy, R * 0.55, cx, cy, R * 1.05);
    edge.addColorStop(0, 'rgba(0,0,0,0)'); edge.addColorStop(1, 'rgba(0,0,0,0.16)');
    bctx.fillStyle = edge; bctx.fillRect(cx - R * 1.6, cy - R * 1.6, R * 3.2, R * 3.2);
    bctx.restore();
    blobPath(1);
    bctx.strokeStyle = 'rgba(255,255,255,0.55)'; bctx.lineWidth = 1.6; bctx.stroke();
    /* specular dot */
    var spec = bctx.createRadialGradient(cx - R * 0.34, cy - R * 0.5, 1, cx - R * 0.34, cy - R * 0.5, R * 0.22);
    spec.addColorStop(0, 'rgba(255,255,255,0.85)'); spec.addColorStop(1, 'rgba(255,255,255,0)');
    bctx.fillStyle = spec; bctx.beginPath(); bctx.arc(cx - R * 0.34, cy - R * 0.5, R * 0.22, 0, 6.29); bctx.fill();
  }
  function drawDust(dt) {
    var theme = curTheme; if (!theme) return;
    var w = dustCv.width / dpr, h = dustCv.height / dpr;
    dctx.clearRect(0, 0, w, h);
    var mode = curParticleMode || '';
    var sig = mode === 'fog' ? 'fog' : mode === 'ash' ? 'ash' : mode === 'fireflies' ? 'fireflies' : mode === 'streaks' ? 'streaks' : theme.signature, t = blobT;
    var foggy = sig.indexOf('fog') > -1;
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i], col = p.alt ? theme.accent2 : theme.particle;
      if (foggy) {
        p.x += dt * 6 * p.sp; if (p.x > w + 90) p.x = -90;
        var fg = dctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, 60 * p.s);
        fg.addColorStop(0, rgbaColor(theme.particle, 0.10)); fg.addColorStop(1, rgbaColor(theme.particle, 0));
        dctx.fillStyle = fg; dctx.beginPath(); dctx.arc(p.x, p.y, 60 * p.s, 0, 6.29); dctx.fill();
      } else if (sig.indexOf('streaks') > -1) {
        p.x -= dt * 170 * p.sp * theme.drift; p.y += dt * 8;
        if (p.x < -30) { p.x = w + 20; p.y = Math.random() * h; }
        dctx.strokeStyle = rgbaColor(col, 0.30); dctx.lineWidth = p.s * 0.7;
        dctx.beginPath(); dctx.moveTo(p.x, p.y); dctx.lineTo(p.x + 15 * p.sp, p.y - 2); dctx.stroke();
      } else if (sig.indexOf('ash') > -1) {
        p.y += dt * 16 * p.sp; p.x += Math.sin(t * p.sp + p.ph) * dt * 8;
        if (p.y > h + 6) { p.y = -6; p.x = Math.random() * w; }
        dctx.fillStyle = rgbaColor(col, 0.45); dctx.beginPath(); dctx.arc(p.x, p.y, p.s * 0.9, 0, 6.29); dctx.fill();
      } else if (sig.indexOf('fireflies') > -1) {
        p.x += Math.sin(t * 0.7 * p.sp + p.ph) * dt * 22;
        p.y += Math.cos(t * 0.55 * p.sp + p.ph) * dt * 16;
        if (p.x < -10) p.x = w + 10; if (p.x > w + 10) p.x = -10;
        if (p.y < -10) p.y = h + 10; if (p.y > h + 10) p.y = -10;
        var tw = 0.35 + 0.65 * Math.abs(Math.sin(t * 1.6 * p.sp + p.ph));
        dctx.fillStyle = rgbaColor(col, 0.75 * tw);
        dctx.beginPath(); dctx.arc(p.x, p.y, p.s * 1.4, 0, 6.29); dctx.fill();
        dctx.fillStyle = rgbaColor(col, 0.16 * tw);
        dctx.beginPath(); dctx.arc(p.x, p.y, p.s * 4.2, 0, 6.29); dctx.fill();
      } else if (mode === 'rain' || mode === 'soft-rain') {
        var spd = mode === 'rain' ? 320 : 130, alp = mode === 'rain' ? 0.38 : 0.20;
        p.y += dt * spd * p.sp; p.x += dt * 30;
        if (p.y > h + 14) { p.y = -14; p.x = Math.random() * w; }
        dctx.strokeStyle = rgbaColor(col, alp); dctx.lineWidth = 1.1;
        dctx.beginPath(); dctx.moveTo(p.x, p.y); dctx.lineTo(p.x - 3, p.y + (mode === 'rain' ? 13 : 8)); dctx.stroke();
      } else if (mode === 'embers') {
        p.y -= dt * 26 * p.sp; p.x += Math.sin(t * 1.4 * p.sp + p.ph) * dt * 14;
        if (p.y < -8) { p.y = h + 8; p.x = Math.random() * w; }
        var tw3 = 0.35 + 0.65 * Math.abs(Math.sin(t * 2.2 * p.sp + p.ph));
        dctx.fillStyle = rgbaColor(col, 0.7 * tw3);
        dctx.beginPath(); dctx.arc(p.x, p.y, p.s * 0.9, 0, 6.29); dctx.fill();
      } else if (mode === 'bokeh') {
        p.y -= dt * 5 * p.sp; p.x += Math.sin(t * 0.3 * p.sp + p.ph) * dt * 5;
        if (p.y < -60) { p.y = h + 10; p.x = Math.random() * w; }
        dctx.fillStyle = rgbaColor(col, 0.10);
        dctx.beginPath(); dctx.arc(p.x, p.y, 14 + p.s * 16, 0, 6.29); dctx.fill();
      } else if (mode === 'sparkle' || mode === 'stars') {
        var tw4 = Math.pow(Math.abs(Math.sin(t * (mode === 'stars' ? 0.8 : 1.8) * p.sp + p.ph)), 3);
        dctx.fillStyle = rgbaColor(col, 0.15 + 0.8 * tw4);
        dctx.beginPath(); dctx.arc(p.x, p.y, p.s * (mode === 'stars' ? 0.8 : 1.2), 0, 6.29); dctx.fill();
        if (mode === 'sparkle' && tw4 > 0.75) {
          dctx.strokeStyle = rgbaColor(col, 0.5); dctx.lineWidth = 1;
          dctx.beginPath(); dctx.moveTo(p.x - 5, p.y); dctx.lineTo(p.x + 5, p.y); dctx.moveTo(p.x, p.y - 5); dctx.lineTo(p.x, p.y + 5); dctx.stroke();
        }
      } else if (mode === 'dust') {
        p.x += dt * 12 * p.sp; p.y += Math.sin(t * 0.4 * p.sp + p.ph) * dt * 4;
        if (p.x > w + 10) { p.x = -10; p.y = Math.random() * h; }
        dctx.fillStyle = rgbaColor(col, 0.30);
        dctx.beginPath(); dctx.arc(p.x, p.y, p.s * 0.8, 0, 6.29); dctx.fill();
      } else {
        p.y -= dt * 9 * p.sp * theme.drift; p.x += Math.sin(t * 0.5 * p.sp + p.ph) * dt * 6;
        if (p.y < -8) { p.y = h + 8; p.x = Math.random() * w; }
        var tw2 = 0.4 + 0.6 * Math.abs(Math.sin(t * 1.3 * p.sp + p.ph));
        dctx.fillStyle = rgbaColor(col, 0.6 * tw2);
        dctx.beginPath(); dctx.arc(p.x, p.y, p.s, 0, 6.29); dctx.fill();
      }
    }
  }

  /* ---------- globe of posters (billboards: front always faces you, never mirrored) ---------- */
  function buildGlobe() {
    globeEl.innerHTML = '';
    slotEls = []; slotTitleIdx = [];
    OFFSETS.forEach(function (off, i) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'poster3d'; b.dataset.slot = i;
      var img = document.createElement('img'); img.alt = ''; img.draggable = false;
      b.appendChild(img); globeEl.appendChild(b); slotEls.push(b);
    });
    assignWindow(TITLES[state.sel].index);
  }
  function assignWindow(centerIdx) {
    var N = TITLES.length;
    slotTitleIdx = OFFSETS.map(function (off) { return ((centerIdx + off) % N + N) % N; });
    slotEls.forEach(function (el, i) {
      var t = TITLES[slotTitleIdx[i]];
      el.querySelector('img').src = t.poster;
      el.title = t.title;
      el.setAttribute('aria-label', t.title);
    });
  }
  function nearestFront(current, target) {
    var twoPi = Math.PI * 2;
    while (target - current > Math.PI) target -= twoPi;
    while (target - current < -Math.PI) target += twoPi;
    return target;
  }
  function focusSlot(slotIdx) {
    var base = OFFSETS[slotIdx] * (Math.PI * 2 / 8);
    targetRotY = nearestFront(rotY, -(base) + Math.round(rotY / (Math.PI * 2)) * (Math.PI * 2));
    /* bring this slot's angle (base + rotY) to a multiple of 2π (front = angle 0) */
    var twoPi = Math.PI * 2;
    var desired = Math.round((rotY + base) / twoPi) * twoPi - base;
    if (Math.abs(desired - rotY) < 0.001) desired = rotY;
    targetRotY = desired;
  }
  function renderGlobe() {
    var w = stageW, h = stageH;
    var cx = w * 0.38, cy = h * 0.47;
    var Rx = Math.min(w * 0.26, 258) * (0.75 + zoom * 0.25);
    for (var i = 0; i < 8; i++) {
      var a = OFFSETS[i] * (Math.PI * 2 / 8) + rotY;
      var z = Math.cos(a), x = cx + Math.sin(a) * Rx;
      var row = (i % 2 === 0) ? -58 : 58;
      var y = cy + row * 0.72 - z * 26 + Math.sin(a) * row * 0.10;
      var depth = (z + 1) / 2;
      var s = (0.60 + depth * 0.52) * zoom;
      var el = slotEls[i];
      el.style.transform = 'translate(-50%,-50%) translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scale(' + s.toFixed(3) + ') rotateZ(' + (Math.sin(a) * 4).toFixed(2) + 'deg)';
      el.style.opacity = (0.38 + depth * 0.62).toFixed(2);
      el.style.zIndex = String(10 + Math.round(depth * 20));
      el.classList.toggle('front', slotTitleIdx[i] === state.sel && depth > 0.85);
      el.style.pointerEvents = depth > 0.25 ? 'auto' : 'none';
    }
  }

  /* ---------- detail card + panel sync ---------- */
  function fillDetail(t, theme) {
    $('dPoster').src = t.poster; $('dPoster').alt = t.title + ' poster';
    $('dEyebrow').textContent = t.genres.join(' · ') + ' — ' + t.type;
    $('dTitle').textContent = t.title;
    $('dMeta').textContent = t.year + ' · ' + t.genres.join(', ');
    var moodChip = $('dMood');
    moodChip.textContent = theme.pairName && theme.pairName.indexOf(theme.moodLabel) > -1
      ? theme.pairName
      : (theme.pairName ? theme.pairName + ' · ' + theme.moodLabel : theme.moodLabel);
    $('dWhy').innerHTML = whyHTML(t, theme);
    $('dQuote').textContent = t.note;
    $('dSig').textContent = theme.signature + ' (blob ×' + theme.blobSpeed.toFixed(1) + ', particles ' + theme.particleCount + ')';
    var r = $('dRatings'); r.innerHTML = '';
    [['IMDb', t.ratings[0].toFixed(1) + '/10', t.ratings[0] / 10], ['Rotten Tomatoes', t.ratings[1] + '%', t.ratings[1] / 100]].forEach(function (row) {
      var d = document.createElement('div'); d.className = 'rating';
      d.innerHTML = '<div class="rating-row"><span>' + row[0] + '</span><strong>' + row[1] + '</strong></div><div class="bar"><i style="width:' + Math.round(row[2] * 100) + '%"></i></div>';
      r.appendChild(d);
    });
    var chips = $('dChips'); chips.innerHTML = '';
    t.genres.forEach(function (g) { var c = document.createElement('span'); c.className = 'chip'; c.textContent = g; chips.appendChild(c); });
    $('nowTitle').textContent = state.mode === 'play' ? 'Playground — ' + $('nowTitle').dataset.title || t.title : t.title;
    $('nowTitle').dataset.title = t.title;
    $('nowTitle').textContent = state.mode === 'play' ? ('Playground, wearing ' + t.title + '’s poster') : t.title;
    $('nowSub').innerHTML = whyHTML(t, theme) + '<br><span style="opacity:.75">Mood ' + theme.moodLabel + ' · signature ' + theme.signature + ' · ' + (theme.duotone ? 'duotone genre blend' : 'blended genres') + '</span>';
    buildSwatches(theme);
    document.querySelectorAll('.title-btn').forEach(function (b) { b.classList.toggle('sel', Number(b.dataset.idx) === t.index); });
    document.querySelectorAll('#wallGrid .wall-card').forEach(function (c) { c.classList.toggle('sel', Number(c.dataset.idx) === t.index); });
  }
  function buildSwatches(theme) {
    var rows = [['Background', theme.bg1], ['Mid', theme.bg2], ['Accent', theme.accent], ['Accent 2', theme.accent2], ['Blob A', theme.blobA], ['Blob B', theme.blobB], ['Blob C', theme.blobC], ['Ink', theme.ink], ['Particle', theme.particle]];
    var box = $('swatches'); box.innerHTML = '';
    rows.forEach(function (r) {
      var s = document.createElement('span'); s.className = 'sw';
      s.innerHTML = '<i style="background:' + r[1] + '"></i>' + r[0];
      s.title = r[0] + ': ' + r[1];
      box.appendChild(s);
    });
  }

  function selectTitle(idx, opts) {
    opts = opts || {};
    state.vibeFocus = opts.vibe || null;
    var prevSel = state.sel;
    state.sel = idx; state.mode = 'title';
    $('playBox').classList.remove('active'); $('backTitleBtn').hidden = true;
    var t = TITLES[idx], theme = themeForTitle(t);
    fillDetail(t, theme);
    syncSliders(t.moodVec);
    state.playGenres = t.genreIds.slice(0, 3).filter(function (id) { return PLAY_GENRES.indexOf(id) > -1; });
    if (!state.playGenres.length) state.playGenres = [18];
    document.querySelectorAll('#genreChips .gchip').forEach(function (c) { c.setAttribute('aria-pressed', String(state.playGenres.indexOf(Number(c.dataset.gid)) > -1)); });
    state.playVibes = t.vibes.map(function (x) { return { id: x.id, strength: x.strength }; });
    syncVibeChips();
    if (!opts.keepGlobe) {
      if (threeOK) focusCard3D(idx);
      else {
        var slot = slotTitleIdx.indexOf(idx);
        if (slot >= 0 && slotTitleIdx[OFFSETS.indexOf(0)] !== idx) focusSlot(slot);
        else if (slot < 0) { assignWindow(idx); focusSlot(OFFSETS.indexOf(0)); }
      }
    }
    transitionTo(theme, opts.instant ? 0 : 900);
    extractPosterColors(t);
    if (state.view !== 'stage' && !opts.stayWall) showView('stage');
  }
  var extracting = {};
  function extractPosterColors(t) {
    if (extracting[t.id] || state.liveColors[t.id]) return;
    extracting[t.id] = true;
    E.posterPalette(t.poster).then(function (cols) {
      if (cols && cols.length) {
        /* guard: a saturated minor region (Mad Max's teal sky) must not re-lead the theme;
           accept live extraction only when it agrees with the curated reading on primary hue */
        var curated = E.themeFor({ genreIds: t.genreIds, mood: t.moodVec, posterColors: t.posterColors, posterTouch: state.touch, strength: state.strength });
        var live = E.themeFor({ genreIds: t.genreIds, mood: t.moodVec, posterColors: cols, posterTouch: state.touch, strength: state.strength });
        var dh = Math.abs(((live.hues.primary - curated.hues.primary + 540) % 360) - 180);
        if (dh > 55) return;
        state.liveColors[t.id] = cols;
        delete state.themeCache[t.id + '|' + state.strength + '|' + state.touch];
        if (state.sel === t.index && state.mode === 'title') { fillDetail(t, themeForTitle(t)); transitionTo(themeForTitle(t), reduced ? 0 : 450); }
        if (state.view === 'wall') buildWall();
      }
    }).catch(function () {});
  }

  /* ---------- playground ---------- */
  function syncSliders(mood) {
    MOOD_KEYS.forEach(function (pair) {
      var inp = $('sl-' + pair[0]);
      if (inp) { inp.value = Math.round(mood[pair[0]] * 100); $('sl-' + pair[0] + '-out').textContent = inp.value; }
    });
  }
  function playFromUI(transitionMs) {
    state.mode = 'play'; state.vibeFocus = null;
    $('playBox').classList.add('active'); $('backTitleBtn').hidden = false;
    state.playMood = {};
    MOOD_KEYS.forEach(function (pair) { state.playMood[pair[0]] = Number($('sl-' + pair[0]).value) / 100; });
    var t = TITLES[state.sel], theme = themeForPlay();
    fillDetail(t, theme);
    transitionTo(theme, transitionMs == null ? 260 : transitionMs);
  }
  function buildPlayground() {
    var box = $('genreChips'); box.innerHTML = '';
    PLAY_GENRES.forEach(function (id) {
      var g = E.GENRES[id];
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'gchip'; b.textContent = g.name; b.dataset.gid = id;
      b.setAttribute('aria-pressed', String(state.playGenres.indexOf(id) > -1));
      b.addEventListener('click', function () {
        var at = state.playGenres.indexOf(id);
        if (at > -1) { if (state.playGenres.length > 1) state.playGenres.splice(at, 1); }
        else { if (state.playGenres.length >= 3) state.playGenres.shift(); state.playGenres.push(id); }
        box.querySelectorAll('.gchip').forEach(function (c) { c.setAttribute('aria-pressed', String(state.playGenres.indexOf(Number(c.dataset.gid)) > -1)); });
        playFromUI();
      });
      box.appendChild(b);
    });
    var sliders = $('moodSliders'); sliders.innerHTML = '';
    MOOD_KEYS.forEach(function (pair) {
      var row = document.createElement('div'); row.className = 'slider-row';
      row.innerHTML = '<label for="sl-' + pair[0] + '">' + pair[1] + '</label>' +
        '<input type="range" id="sl-' + pair[0] + '" min="0" max="100" value="50">' +
        '<output id="sl-' + pair[0] + '-out">50</output>';
      sliders.appendChild(row);
      row.querySelector('input').addEventListener('input', function (ev) {
        $('sl-' + pair[0] + '-out').textContent = ev.target.value;
        playFromUI();
      });
    });
    $('posterTouch').addEventListener('input', function (ev) {
      $('posterTouchOut').textContent = ev.target.value + '%';
      state.touch = Number(ev.target.value) / 100;
      state.themeCache = {};
      if (state.mode === 'play') playFromUI();
      else { var t = TITLES[state.sel]; fillDetail(t, themeForTitle(t)); transitionTo(themeForTitle(t), 350); }
      if (state.view === 'wall') buildWall();
    });
    $('surpriseBtn').addEventListener('click', function () {
      var pool = PLAY_GENRES.slice(), picks = [];
      var n = 1 + Math.floor(Math.random() * 3);
      for (var i = 0; i < n; i++) picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      state.playGenres = picks;
      box.querySelectorAll('.gchip').forEach(function (c) { c.setAttribute('aria-pressed', String(picks.indexOf(Number(c.dataset.gid)) > -1)); });
      var rnd = function () { return Math.round((Math.random() < 0.3 ? Math.random() * 0.25 : 0.25 + Math.random() * 0.65) * 100); };
      MOOD_KEYS.forEach(function (pair) { var v = rnd(); $('sl-' + pair[0]).value = v; $('sl-' + pair[0] + '-out').textContent = v; });
      playFromUI(700);
    });
    $('backTitleBtn').addEventListener('click', function () { selectTitle(state.sel); });
  }

  /* ---------- wall view ---------- */
  function buildWall() {
    var grid = $('wallGrid'); grid.innerHTML = '';
    TITLES.forEach(function (t) {
      var theme = themeForTitle(t);
      var card = document.createElement('button');
      card.type = 'button'; card.className = 'wall-card' + (t.index === state.sel ? ' sel' : '');
      card.dataset.idx = t.index;
      var gl = I.parseColor(theme.glassStrong), bg2r = I.oklchToRgb255(I.parseColor(theme.bg2).o);
      var comp = I.compositeRgb(I.oklchToRgb255(gl.o), gl.a, bg2r);
      var bodyHex = '#' + comp.map(function (v) { var s = v.toString(16); return s.length < 2 ? '0' + s : s; }).join('');
      card.innerHTML =
        '<div class="wc-art" style="background:linear-gradient(135deg,' + theme.bg1 + ',' + theme.bg2 + ' 55%,' + theme.bg3 + ')">' +
        '<div class="wc-left">' +
        '<div class="wc-blob" style="background:linear-gradient(135deg,' + theme.blobA + ',' + theme.blobB + ');box-shadow:0 0 22px ' + theme.glow + '"></div>' +
        '<div class="wc-blob2" style="background:' + theme.accent2 + '"></div>' +
        '</div>' +
        '<img alt="" loading="lazy" src="' + t.poster + '">' +
        '</div>' +
        '<div class="wc-bar" style="background:linear-gradient(90deg,' + theme.accent + ',' + theme.blobC + ')"></div>' +
        '<div class="wc-body" style="background:' + bodyHex + ';color:' + theme.ink + '">' +
        '<span class="wc-title">' + t.title + '</span>' +
        '<span class="wc-sub">' + (theme.pairName || theme.moodLabel) + ' · ' + theme.look + '</span>' +
        '</div>';
      card.addEventListener('click', function () { selectTitle(t.index); });
      grid.appendChild(card);
    });
  }
  function showView(v) {
    state.view = v;
    $('wallView').hidden = v !== 'wall';
    $('vibesView').hidden = v !== 'vibes';
    $('btnWall').setAttribute('aria-pressed', String(v === 'wall'));
    $('btnStage').setAttribute('aria-pressed', String(v === 'stage'));
    $('btnVibes').setAttribute('aria-pressed', String(v === 'vibes'));
    if (v === 'wall') buildWall();
    if (v === 'vibes') buildVibesWall();
  }
  function repTitleForVibe(id) {
    var lead = TITLES.findIndex(function (t) { return t.vibes[0] && t.vibes[0].id === id; });
    if (lead >= 0) return lead;
    return TITLES.findIndex(function (t) { return t.vibes.some(function (x) { return x.id === id; }); });
  }
  var VIBE_LIGHT_POS = {
    'crime': [50, 4], 'mystery': [74, 30], 'organized-crime': [50, 2], 'claustrophobic': [50, 52],
    'romantic': [28, 26], 'love': [66, 24], 'sexy': [36, 18], 'wild': [50, 44],
    'mind-bending': [64, 28], 'mind-blowing': [50, 42], 'heist': [70, 26],
    'psychological': [24, 66], 'cyberpunk': [78, 18], 'space': [70, 22], 'supernatural': [60, 30]
  };
  function buildVibesWall() {
    var grid = $('vibeGrid'); grid.innerHTML = '';
    var TV = window.ThemeVibes;
    TV.ORDER.forEach(function (id) {
      var v = TV.VIBES[id], rep = repTitleForVibe(id), repT = rep >= 0 ? TITLES[rep] : null;
      /* tile = the vibe itself leading, so light/effect/blob shape read without the label */
      var theme = E.themeFor({
        genreIds: repT ? repT.genreIds : [18],
        vibes: [{ id: id, strength: 1 }].concat(repT ? repT.vibes.filter(function (x) { return x.id !== id; }).slice(0, 2) : []),
        mood: repT ? repT.moodVec : M(.5, .5, .5, .5, .5),
        posterColors: repT ? posterColorsOf(repT) : [], posterTouch: repT ? state.touch * 0.4 : 0,
        strength: state.strength
      });
      var count = TITLES.filter(function (t) { return t.vibes.some(function (x) { return x.id === id; }); }).length;
      var tile = document.createElement('button');
      tile.type = 'button'; tile.className = 'vibe-tile'; tile.dataset.vibe = id;
      var LP = VIBE_LIGHT_POS[id] || [38, 42];
      tile.style.background = 'radial-gradient(circle at ' + LP[0] + '% ' + LP[1] + '%, ' + rgbaColor(theme.accent2, .38) + ', transparent 55%), linear-gradient(140deg,' + theme.bg1 + ',' + theme.bg2 + ' 55%,' + theme.bg3 + ')';
      tile.style.color = theme.ink;
      var fxPat = v.effect && TV.EFFECTS[v.effect] ? TV.EFFECTS[v.effect].pattern : null;
      var bs = 56 * (v.blobScale || 1), bw = bs, bh = bs;
      var brad = v.blobAmp >= 1.1 ? '62% 38% 55% 45% / 48% 55% 45% 52%' : v.blobAmp < .65 ? '50% 50% 46% 54% / 54% 46% 52% 48%' : '48% 52% 55% 45% / 55% 48% 52% 45%';
      if (id === 'wild') { bw = bs * 1.55; bh = bs * .72; brad = '58% 42% 62% 38% / 68% 58% 42% 32%'; }
      if (id === 'claustrophobic') { bw = bs * .82; bh = bs * .66; }
      if (id === 'mind-blowing') { bw = bs * 1.3; bh = bs * 1.3; }
      if (id === 'mind-bending') { brad = '50% 50% 50% 50% / 50% 50% 50% 50%'; }
      var dur = Math.max(4, Math.min(30, 12 / (v.blobSpeed || 1))).toFixed(1);
      var rimShadow = id === 'organized-crime'
        ? 'inset 0 0 0 3px ' + theme.accent + ', '
        : 'inset -8px -10px 18px rgba(0,0,0,.25), inset 6px 8px 14px rgba(255,255,255,.35), ';
      tile.innerHTML =
        (fxPat ? '<div class="vt-fx pat-' + fxPat + '"></div>' : '') +
        '<div class="vt-blob" style="width:' + Math.round(bw) + 'px;height:' + Math.round(bh) + 'px;border-radius:' + brad + ';animation-duration:' + dur + 's;background:linear-gradient(140deg,' + theme.blobA + ',' + theme.blobB + ');box-shadow:' + rimShadow + '0 0 26px ' + theme.glow + '"></div>' +
        (id === 'heist' ? '<div class="vt-glint" style="left:' + LP[0] + '%;top:' + LP[1] + '%"></div>' : '') +
        '<span class="vt-name">' + v.label + '</span>' +
        '<span class="vt-sub">' + (count ? count + (count === 1 ? ' title' : ' titles') : 'in the playground') + ' · ' + theme.effect + '</span>' +
        '<div class="vt-bar" style="background:linear-gradient(90deg,' + theme.accent + ',' + theme.blobC + ')"></div>';
      tile.addEventListener('click', function () {
        if (rep >= 0) selectTitle(rep, { vibe: id });
        else {
          state.playVibes = [{ id: id, strength: 1 }];
          syncVibeChips();
          showView('stage');
          playFromUI(700);
        }
      });
      grid.appendChild(tile);
    });
  }
  function syncVibeChips() {
    document.querySelectorAll('#vibeChips .gchip').forEach(function (c) {
      var id = c.dataset.vibe, at = -1;
      state.playVibes.forEach(function (x, i) { if (x.id === id) at = i; });
      c.className = 'gchip' + (at === 0 ? ' vlead' : at > 0 ? ' vsup' : '');
      c.setAttribute('aria-pressed', String(at > -1));
    });
  }
  function buildVibeChips() {
    var box = $('vibeChips'); if (!box || !window.ThemeVibes) return;
    box.innerHTML = '';
    ThemeVibes.ORDER.forEach(function (id) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'gchip'; b.textContent = ThemeVibes.VIBES[id].label; b.dataset.vibe = id;
      b.addEventListener('click', function () {
        var at = state.playVibes.findIndex(function (x) { return x.id === id; });
        if (at === 0) state.playVibes = state.playVibes.slice(1).map(function (x, i) { return { id: x.id, strength: i === 0 ? 1 : 0.5 }; });
        else if (at > 0) state.playVibes.splice(at, 1);
        else if (state.playVibes.length < 3) state.playVibes.push({ id: id, strength: state.playVibes.length === 0 ? 1 : state.playVibes.length === 1 ? 0.6 : 0.4 });
        syncVibeChips();
        playFromUI();
      });
      box.appendChild(b);
    });
    syncVibeChips();
  }

  /* ---------- titles grid + metrics ---------- */
  function buildTitleGrid() {
    var grid = $('titleGrid'); grid.innerHTML = '';
    TITLES.forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'title-btn' + (t.index === state.sel ? ' sel' : ''); b.dataset.idx = t.index;
      b.innerHTML = '<img alt="" loading="lazy" src="' + t.poster + '"><span>' + t.title + '</span>';
      b.addEventListener('click', function () { selectTitle(t.index); });
      grid.appendChild(b);
    });
  }
  function oklabOf(hex) { var o = I.hexToOklch(hex); return [o.l, o.c * Math.cos(o.h * Math.PI / 180), o.c * Math.sin(o.h * Math.PI / 180)]; }
  function themeDistance(a, b) {
    var keys = [['bg1', 1.2], ['bg2', 0.8], ['blobA', 1.0], ['blobB', 0.9], ['accent', 0.9], ['accent2', 0.6]];
    var d = 0;
    keys.forEach(function (k) {
      var x = oklabOf(a[k[0]]), y = oklabOf(b[k[0]]);
      d += k[1] * ((x[0] - y[0]) * (x[0] - y[0]) + (x[1] - y[1]) * (x[1] - y[1]) + (x[2] - y[2]) * (x[2] - y[2]));
    });
    return Math.sqrt(d);
  }
  function runMetrics() {
    var el = $('metrics');
    try {
      var pool = Object.keys(E.GENRES).map(Number), worst = { ink: 99, muted: 99, faint: 99, accentText: 99, onAccent: 99 }, n = 0;
      function eff(fg, bg) { var f = I.parseColor(fg), b = I.parseColor(bg); var br = I.oklchToRgb255(b.o); return I.contrastOfRgb(I.compositeRgb(I.oklchToRgb255(f.o), f.a, br), br); }
      var gridM = [0, .5, 1];
      for (var i = 0; i < pool.length; i++) for (var j = i; j < pool.length; j++) {
        for (var bi = 0; bi < 3; bi++) for (var wi = 0; wi < 3; wi++) for (var ti = 0; ti < 3; ti++) {
          var th = E.themeFor({ genreIds: j === i ? [pool[i]] : [pool[i], pool[j]], mood: M(gridM[bi], gridM[wi], gridM[ti], .5, .5) });
          n++;
          worst.ink = Math.min(worst.ink, eff(th.ink, th.glassStrong));
          worst.muted = Math.min(worst.muted, eff(th.muted, th.glassStrong));
          worst.faint = Math.min(worst.faint, eff(th.faint, th.glassStrong));
          worst.accentText = Math.min(worst.accentText, eff(th.accentText, th.glassStrong));
          worst.onAccent = Math.min(worst.onAccent, I.contrastOfRgb(I.oklchToRgb255(I.parseColor(th.onAccent).o), I.oklchToRgb255(I.parseColor(th.accent).o)));
        }
      }
      var minD = 1e9, pairNames = '';
      var themes = TITLES.map(function (t) { return themeForTitle(t); });
      for (var a = 0; a < TITLES.length; a++) for (var b2 = a + 1; b2 < TITLES.length; b2++) {
        var d = themeDistance(themes[a], themes[b2]);
        if (d < minD) { minD = d; pairNames = TITLES[a].title + ' ↔ ' + TITLES[b2].title; }
      }
      var minAll = Math.min(worst.ink, worst.muted, worst.faint, worst.accentText, worst.onAccent);
      /* closest vibe pairs (vibe-only themes, neutral mood) */
      var vibeThemes = ThemeVibes.ORDER.map(function (id) {
        return { id: id, th: E.themeFor({ genreIds: [18], vibes: [{ id: id, strength: 1 }], mood: M(.5, .5, .5, .5, .5), strength: state.strength }) };
      });
      var vibePairs = [];
      for (var va = 0; va < vibeThemes.length; va++) for (var vb2 = va + 1; vb2 < vibeThemes.length; vb2++) {
        vibePairs.push({ d: themeDistance(vibeThemes[va].th, vibeThemes[vb2].th), a: vibeThemes[va].id, b: vibeThemes[vb2].id });
      }
      vibePairs.sort(function (x, y) { return x.d - y.d; });
      /* transition midpoints: blend consecutive title themes, ink picked by better contrast (lab rule) */
      var midMin = 99;
      for (var ma = 0; ma < themes.length - 1; ma++) {
        [.25, .5, .75].forEach(function (tt) {
          var bl = inkSafeBlend(themes[ma], themes[ma + 1], tt);
          var bgL = I.parseColor(bl.bg2), glL = I.parseColor(bl.glassStrong);
          var effL = I.compositeRgb(I.oklchToRgb255(glL.o), glL.a, I.oklchToRgb255(bgL.o));
          ['ink', 'muted', 'faint', 'accentText'].forEach(function (k) {
            var p = I.parseColor(bl[k]);
            midMin = Math.min(midMin, I.contrastOfRgb(I.compositeRgb(I.oklchToRgb255(p.o), p.a, effL), effL));
          });
        });
      }
      el.innerHTML = '<strong>Engine check (live):</strong> ' + n.toLocaleString() + ' genre-pair × mood combinations.<br>' +
        'Worst text contrast: <strong class="' + (minAll >= 4.5 ? '' : 'bad') + '">' + minAll.toFixed(2) + ':1</strong> (floor 4.5:1) — ink ' + worst.ink.toFixed(1) + ', muted ' + worst.muted.toFixed(1) + ', faint ' + worst.faint.toFixed(1) + ', accent text ' + worst.accentText.toFixed(1) + ', on-accent ' + worst.onAccent.toFixed(1) + '.<br>' +
        'Closest two title themes: <strong>' + pairNames + '</strong> at perceptual distance <strong>' + minD.toFixed(3) + '</strong> (0 = identical).<br>' +
        'Transition midpoints (ink/muted, best-of-both rule): worst <strong class="' + (midMin >= 4.5 ? '' : 'bad') + '">' + midMin.toFixed(2) + ':1</strong>.<br>' +
        'Closest vibes: <strong>' + (vibePairs[0] ? vibePairs[0].a + ' ↔ ' + vibePairs[0].b + ' (' + vibePairs[0].d.toFixed(3) + ')' : '—') + '</strong>' +
        (vibePairs[1] ? ', then ' + vibePairs[1].a + ' ↔ ' + vibePairs[1].b + ' (' + vibePairs[1].d.toFixed(3) + ')' : '') + '.';
      setTimeout(function () { el.innerHTML += '<br>Render: ~<strong>' + fpsValue + ' fps</strong> (rAF sample, headless).'; }, 1800);
    } catch (err) { el.textContent = 'Engine check failed: ' + err.message; }
  }

  /* ---------- sizing + main loop ---------- */
  function resize() {
    var r = stageEl.getBoundingClientRect();
    stageW = r.width; stageH = r.height;
    [blobCv, dustCv].forEach(function (cv) {
      cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    });
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seedParticles(curTheme || { particleCount: 60, signature: '' });
    particleSig = curTheme ? curTheme.signature : '';
    if (threeOK) resize3D();
  }
  var lastT = performance.now();
  function tick(now) {
    var dt = Math.min((now - lastT) / 1000, 0.05); lastT = now;
    if (trans) {
      var p = clamp((now - trans.start) / trans.dur, 0, 1);
      var e = p * p * (3 - 2 * p);
      if (p >= 1) { var doneTheme = trans.to; trans = null; applyTheme(doneTheme); }
      else applyTheme(inkSafeBlend(trans.from, trans.to, e));
    }
    /* globe motion (still=1 freezes the drift so screenshots are deterministic) */
    if (!reduced && !stillMode && now - lastInteract > 2600 && state.view === 'stage') { targetRotY += dt * 0.045; rotY = targetRotY; }
    else if (Math.abs(targetRotY - rotY) > 0.0004) { rotY += (targetRotY - rotY) * Math.min(1, dt * 5.5); }
    else if (Math.abs(velY) > 0.0005) { rotY += velY * dt * 60; targetRotY = rotY; velY *= 0.92; }
    fpsFrames++;
    if (now - fpsStart >= 1000) { fpsValue = Math.round(fpsFrames * 1000 / Math.max(1, now - fpsStart)); fpsFrames = 0; fpsStart = now; }
    if (threeOK) update3D(dt, now); else { drawBlob(now, dt); renderGlobe(); }
    if (state.view === 'stage') drawDust(dt);
    requestAnimationFrame(tick);
  }

  /* ---------- generated posters for titles without poster data ---------- */
  function placeholderPoster(t) {
    var th = E.themeFor({ genreIds: t.genreIds, vibes: t.vibes, mood: t.moodVec, posterColors: t.posterColors, posterTouch: .5, strength: state.strength });
    var cv = document.createElement('canvas'); cv.width = 342; cv.height = 513;
    var x = cv.getContext('2d');
    var g = x.createLinearGradient(0, 0, 342, 513);
    g.addColorStop(0, th.bg1); g.addColorStop(.55, th.bg2); g.addColorStop(1, th.bg3);
    x.fillStyle = g; x.fillRect(0, 0, 342, 513);
    var rg = x.createRadialGradient(171, 195, 8, 171, 195, 150);
    rg.addColorStop(0, th.blobA); rg.addColorStop(.62, th.blobB); rg.addColorStop(1, th.blobC);
    x.fillStyle = rg; x.beginPath(); x.arc(171, 195, 102, 0, 6.29); x.fill();
    x.fillStyle = 'rgba(255,255,255,.95)'; x.textAlign = 'center';
    x.font = '600 27px Georgia, serif';
    var words = t.title.split(' '), lines = [], cur = '';
    words.forEach(function (w) { if ((cur + ' ' + w).trim().length > 15 && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); });
    if (cur) lines.push(cur);
    lines.slice(0, 4).forEach(function (ln, i) { x.fillText(ln, 171, 345 + i * 32); });
    x.font = '12px sans-serif'; x.fillStyle = 'rgba(255,255,255,.72)';
    x.fillText(t.year + ' · ' + t.genres.join(' · '), 171, 472);
    return cv.toDataURL('image/png');
  }

  /* ---------- real 3D stage (mockup shader look, ported) ---------- */
  var threeOK = false, renderer3 = null, scene3 = null, camera3 = null, blobU3 = null, skyU3 = null;
  var blobMesh3 = null, blobGroup3 = null, halo3 = null, cards3 = [], dust3 = [];
  var globeQuat3 = null, globeEuler3 = null;
  var yaw3 = 0, targetYaw3 = 0, pitch3 = 0, targetPitch3 = 0, velYaw3 = 0;
  var dist3 = 23, targetDist3 = 23, baseDist3 = 23, spread3 = 1, compY3 = 0.55, resize3Done = false;
  var elapsed3 = 0, blobBase3 = null, lookX3 = 0, lastInput3 = 0, focus3 = false, lookCur3 = null;
  var NOISE_GLSL3 = [
    'vec3 mod289(vec3 x){return x - floor(x*(1.0/289.0))*289.0;}',
    'vec4 mod289(vec4 x){return x - floor(x*(1.0/289.0))*289.0;}',
    'vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}',
    'vec4 taylorInvSqrt(vec4 r){return 1.79284291400159 - 0.85373472095314*r;}',
    'float snoise(vec3 v){',
    '  vec2 C = vec2(1.0/6.0, 1.0/3.0); vec4 D = vec4(0.0,0.5,1.0,2.0);',
    '  vec3 i = floor(v + dot(v, C.yyy)); vec3 x0 = v - i + dot(i, C.xxx);',
    '  vec3 g = step(x0.yzx, x0.xyz); vec3 l = 1.0 - g;',
    '  vec3 i1 = min(g.xyz, l.zxy); vec3 i2 = max(g.xyz, l.zxy);',
    '  vec3 x1 = x0 - i1 + C.xxx; vec3 x2 = x0 - i2 + C.yyy; vec3 x3 = x0 - D.yyy;',
    '  i = mod289(i);',
    '  vec4 p = permute(permute(permute(i.z + vec4(0.0,i1.z,i2.z,1.0)) + i.y + vec4(0.0,i1.y,i2.y,1.0)) + i.x + vec4(0.0,i1.x,i2.x,1.0));',
    '  float n_ = 0.142857142857; vec3 ns = n_ * D.wyz - D.xzx;',
    '  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);',
    '  vec4 x_ = floor(j * ns.z); vec4 y_ = floor(j - 7.0 * x_);',
    '  vec4 x = x_ * ns.x + ns.yyyy; vec4 y = y_ * ns.x + ns.yyyy;',
    '  vec4 h = 1.0 - abs(x) - abs(y);',
    '  vec4 b0 = vec4(x.xy,y.xy); vec4 b1 = vec4(x.zw,y.zw);',
    '  vec4 s0 = floor(b0)*2.0 + 1.0; vec4 s1 = floor(b1)*2.0 + 1.0;',
    '  vec4 sh = -step(h, vec4(0.0));',
    '  vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy; vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;',
    '  vec3 p0 = vec3(a0.xy,h.x); vec3 p1 = vec3(a0.zw,h.y); vec3 p2 = vec3(a1.xy,h.z); vec3 p3 = vec3(a1.zw,h.w);',
    '  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));',
    '  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;',
    '  vec4 m = max(0.6 - vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)), 0.0); m = m*m;',
    '  return 42.0 * dot(m*m, vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));',
    '}'
  ].join('\n');
  var SKY_GLSL3 = [
    'float hash21(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}',
    'float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash21(i),hash21(i+vec2(1.0,0.0)),f.x),mix(hash21(i+vec2(0.0,1.0)),hash21(i+vec2(1.0,1.0)),f.x),f.y); }',
    'float fbm(vec2 p){ float s=0.0,a=0.5; for(int i=0;i<5;i++){s+=a*vnoise(p);p=p*2.02+vec2(13.7,9.1);a*=0.5;} return s; }',
    'vec3 skyColor(vec2 uv, float t, vec3 cTop, vec3 cBot, vec3 cCloud, vec3 cSun, float sunI){',
    '  vec3 col = mix(cTop, cBot, smoothstep(0.0,1.0, uv.y*0.65 + uv.x*0.35));',
    '  float n1 = fbm(uv*2.6 + vec2(t*0.008, -t*0.006));',
    '  float n2 = fbm(uv*4.1 - vec2(t*0.006, t*0.009) + n1*0.6);',
    '  float cloud = smoothstep(0.43,0.86,n1*0.6+n2*0.55);',
    '  vec3 pastel = mix(cCloud, cBot, n2*0.45);',
    '  col = mix(col, pastel, cloud*0.42);',
    '  float sun = exp(-length((uv - vec2(0.78,0.78))*vec2(1.1,1.4))*3.0);',
    '  col += cSun*sun*sunI;',
    '  col += cTop*exp(-length(uv-vec2(0.14,0.25))*2.6)*0.08;',
    '  return col; }'
  ].join('\n');
  function seeded3(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  function roundedClip(x, w, h, r) {
    x.beginPath();
    x.moveTo(r, 0); x.lineTo(w - r, 0); x.quadraticCurveTo(w, 0, w, r); x.lineTo(w, h - r);
    x.quadraticCurveTo(w, h, w - r, h); x.lineTo(r, h); x.quadraticCurveTo(0, h, 0, h - r);
    x.lineTo(0, r); x.quadraticCurveTo(0, 0, r, 0); x.closePath();
  }
  function init3D() {
    if (!window.THREE) return false;
    try {
      var THREE = window.THREE;
      THREE.ColorManagement && (THREE.ColorManagement.enabled = false);
      var canvas = $('gl3d');
      renderer3 = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
      renderer3.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer3.setSize(stageW, stageH, false);
      renderer3.outputEncoding = THREE.sRGBEncoding;
      scene3 = new THREE.Scene();
      camera3 = new THREE.PerspectiveCamera(46, stageW / Math.max(1, stageH), .1, 140);
      camera3.position.set(0, compY3 + 4.2, dist3);
      skyU3 = { uTime: { value: 0 }, uSkyTop: { value: new THREE.Color('#dff1ff') }, uSkyBot: { value: new THREE.Color('#fbe3f1') },
        uCloud: { value: new THREE.Color('#ffffff') }, uSun: { value: new THREE.Color('#ffc94d') }, uSunI: { value: .11 } };
      var sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
        uniforms: skyU3, depthTest: false, depthWrite: false,
        vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.9999,1.0); }',
        fragmentShader: 'uniform float uTime; uniform vec3 uSkyTop,uSkyBot,uCloud,uSun; uniform float uSunI; varying vec2 vUv;\n' + SKY_GLSL3 + 'void main(){ gl_FragColor=vec4(skyColor(vUv,uTime,uSkyTop,uSkyBot,uCloud,uSun,uSunI),1.0); }'
      }));
      sky.renderOrder = -1000; sky.frustumCulled = false; scene3.add(sky);
      blobGroup3 = new THREE.Group(); scene3.add(blobGroup3);
      blobU3 = { uTime: { value: 0 }, uSplash: { value: 0 }, uPointer: { value: 0 },
        uPointerDir: { value: new THREE.Vector2(0, 0) },
        uBlue: { value: new THREE.Color('#5b8cff') }, uPink: { value: new THREE.Color('#ff86b8') },
        uYellow: { value: new THREE.Color('#ffc94d') }, uDeep: { value: new THREE.Color('#9bb8ff') },
        uRim: { value: new THREE.Color('#ffc94d') }, uFold: { value: 0 },
        uAmp: { value: 1 }, uFlowSpeed: { value: 1 } };
      var blobMat = new THREE.ShaderMaterial({
        uniforms: blobU3, transparent: false,
        vertexShader: NOISE_GLSL3 + '\nuniform float uTime; uniform float uSplash; uniform float uPointer; uniform vec2 uPointerDir; uniform float uAmp; uniform float uFlowSpeed; uniform float uFold;\nvarying vec3 vN; varying vec3 vV; varying vec3 vP; varying float vFlow;\nvec3 dispPos(vec3 p){ vec3 mp = mix(p, vec3(abs(p.x), p.y, p.z), uFold); float t = uTime * 0.16 * uFlowSpeed; float n = (snoise(mp * 0.85 + vec3(t, -t * 0.6, t * 0.4)) * 0.055 + snoise(mp * 1.7 - vec3(t * 0.5, t * 0.4, -t * 0.4)) * 0.012) * uAmp; float wave = sin(mp.y * 3.0 - uTime * 3.0) * uSplash * 0.07 + uSplash * 0.05; float bulge = pow(max(0.0,dot(mp,normalize(vec3(uPointerDir,0.6)))),3.0) * uPointer * 0.05; return mp * (2.95 + n + wave + bulge); }\nvoid main(){ vec3 p = normalize(position); vec3 up = abs(p.y) < 0.9 ? vec3(0.0,1.0,0.0) : vec3(1.0,0.0,0.0); vec3 t1 = normalize(cross(up,p)); vec3 t2 = cross(p,t1); float e = 0.012; vec3 p0 = dispPos(p), p1 = dispPos(normalize(p + t1*e)), p2 = dispPos(normalize(p + t2*e)); vec3 nrm = normalize(cross(p1-p0, p2-p0)); vFlow = snoise(p * 1.4 + vec3(uTime*0.18, -uTime*0.13, 0.0)); vP = p; vN = normalize(normalMatrix * nrm); vec4 mv = modelViewMatrix * vec4(p0,1.0); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform float uTime; uniform float uSplash; uniform vec3 uBlue,uPink,uYellow,uDeep,uRim; varying vec3 vN; varying vec3 vV; varying vec3 vP; varying float vFlow;\nvoid main(){ vec3 N = normalize(vN), V = normalize(vV); float ndv = max(dot(N,V),0.0); float fres = pow(1.0 - ndv, 3.0); vec3 P = normalize(vP); vec3 fd = normalize(vec3(cos(uTime*0.07)*0.92, 0.38 + 0.18*sin(uTime*0.11), sin(uTime*0.07)*0.35)); float s = dot(P, fd) + 0.08*sin(uTime*0.20 + P.y*1.6 - P.x*1.2); vec3 inner = mix(uBlue, uPink, smoothstep(-1.0, 0.7, s)); float yd = dot(P, normalize(vec3(0.25, 0.90, 0.45))); inner = mix(inner, uYellow, smoothstep(0.88, 0.99, yd) * 0.28); vec3 L1 = normalize(vec3(-0.5,0.85,0.7)); float ndl = max(dot(N,L1),0.0); vec3 col = inner * (0.70 + 0.42*ndl); vec3 rim = mix(uBlue, uPink, clamp(0.5 + 0.5*s + fres*0.4, 0.0, 1.0)); rim = mix(rim, uRim, 0.4); rim = mix(rim, vec3(1.0), 0.12); col = mix(col, rim, fres * 0.42); vec3 L2 = normalize(vec3(0.75,0.3,0.55)); vec3 H1 = normalize(L1+V), H2 = normalize(L2+V); col += vec3(1.0) * (pow(max(dot(N,H1),0.0), 260.0)*0.65 + pow(max(dot(N,H1),0.0), 22.0)*0.06); col += uYellow * pow(max(dot(N,H2),0.0), 60.0) * 0.12; col += uPink * fres * uSplash * 0.18; gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0); }'
      });
      blobMesh3 = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 24), blobMat);
      blobMesh3.scale.setScalar(.82);
      blobGroup3.add(blobMesh3);
      var haloCanvas = document.createElement('canvas'); haloCanvas.width = haloCanvas.height = 128;
      var hx = haloCanvas.getContext('2d');
      var hg = hx.createRadialGradient(64, 64, 4, 64, 64, 64);
      hg.addColorStop(0, 'rgba(255,255,255,.85)'); hg.addColorStop(.45, 'rgba(255,255,255,.35)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
      hx.fillStyle = hg; hx.fillRect(0, 0, 128, 128);
      halo3 = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(haloCanvas), transparent: true, depthWrite: false, opacity: .55, color: new THREE.Color('#ff86b8') }));
      halo3.scale.set(11, 11, 1); blobGroup3.add(halo3);
      /* soft dust points */
      var softCanvas = document.createElement('canvas'); softCanvas.width = softCanvas.height = 64;
      var sx = softCanvas.getContext('2d');
      var sg = sx.createRadialGradient(32, 32, 1, 32, 32, 32);
      sg.addColorStop(0, 'rgba(255,255,255,.9)'); sg.addColorStop(.4, 'rgba(255,255,255,.4)'); sg.addColorStop(1, 'rgba(255,255,255,0)');
      sx.fillStyle = sg; sx.fillRect(0, 0, 64, 64);
      var dustPos = new Float32Array(160 * 3);
      for (var di = 0; di < 160; di++) {
        var a = seeded3(di * 3 + 7) * 6.283, el = (seeded3(di * 5 + 7) - .5) * 2.4, rr2 = 9 + seeded3(di * 7 + 7) * 13;
        dustPos[di * 3] = Math.cos(el) * Math.cos(a) * rr2; dustPos[di * 3 + 1] = Math.sin(el) * rr2 * .72; dustPos[di * 3 + 2] = Math.cos(el) * Math.sin(a) * rr2;
      }
      var dustGeo = new THREE.BufferGeometry();
      dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
      var dustPts = new THREE.Points(dustGeo, new THREE.PointsMaterial({ size: .42, map: new THREE.CanvasTexture(softCanvas), transparent: true, opacity: .65, depthWrite: false, sizeAttenuation: true, color: new THREE.Color('#ffffff') }));
      scene3.add(dustPts); dust3.push(dustPts);
      /* poster cards on a sphere: 8 per row, latitude rows */
      var cardGeo = new THREE.PlaneGeometry(1.62, 2.43);
      var shadowGeo = new THREE.PlaneGeometry(1.62 * 1.26, 2.43 * 1.2);
      var shCv = document.createElement('canvas'); shCv.width = shCv.height = 128;
      var shx = shCv.getContext('2d');
      var shg = shx.createRadialGradient(64, 64, 8, 64, 64, 64);
      shg.addColorStop(0, 'rgba(255,255,255,.55)'); shg.addColorStop(.55, 'rgba(255,255,255,.22)'); shg.addColorStop(1, 'rgba(255,255,255,0)');
      shx.fillStyle = shg; shx.fillRect(0, 0, 128, 128);
      var shadowTex = new THREE.CanvasTexture(shCv);
      var lats = [-38, -19, 0, 19, 38];
      TITLES.forEach(function (t, i) {
        var cv = document.createElement('canvas'); cv.width = 256; cv.height = 384;
        var ctx2 = cv.getContext('2d');
        var th0 = themeForTitle(t);
        function drawCard(img) {
          ctx2.clearRect(0, 0, 256, 384);
          ctx2.save(); roundedClip(ctx2, 256, 384, 18); ctx2.clip();
          if (img) {
            var sc = Math.max(256 / img.width, 384 / img.height);
            ctx2.drawImage(img, (256 - img.width * sc) / 2, (384 - img.height * sc) / 2, img.width * sc, img.height * sc);
          } else {
            var grd = ctx2.createLinearGradient(0, 0, 256, 384);
            grd.addColorStop(0, th0.bg1); grd.addColorStop(.6, th0.bg2); grd.addColorStop(1, th0.bg3);
            ctx2.fillStyle = grd; ctx2.fillRect(0, 0, 256, 384);
          }
          var gl2 = ctx2.createLinearGradient(0, 0, 180, 260);
          gl2.addColorStop(0, 'rgba(255,255,255,.18)'); gl2.addColorStop(.4, 'rgba(255,255,255,0)');
          ctx2.fillStyle = gl2; ctx2.fillRect(0, 0, 256, 384);
          ctx2.restore();
        }
        drawCard(null);
        var tex = new THREE.CanvasTexture(cv);
        tex.encoding = THREE.sRGBEncoding; tex.anisotropy = 4;
        if (t.poster) {
          var im2 = new Image(); im2.crossOrigin = 'anonymous';
          im2.onload = function () { drawCard(im2); tex.needsUpdate = true; window.__texOk = (window.__texOk || 0) + 1; };
          im2.onerror = function () { drawCard(null); tex.needsUpdate = true; window.__texErr = (window.__texErr || 0) + 1; };
          im2.src = t.poster;
        }
        var mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: .4, depthWrite: true, side: THREE.FrontSide });
        var mesh = new THREE.Mesh(cardGeo, mat);
        mesh.userData.idx = i;
        var shMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: .5, color: new THREE.Color('#ff86b8') });
        var shadow = new THREE.Mesh(shadowGeo, shMat);
        shadow.position.set(.12, -.16, -.12);
        mesh.add(shadow);
        scene3.add(mesh);
        var row = Math.floor(i / 8), slot = i % 8;
        var lat = lats[row % lats.length] * Math.PI / 180;
        var lon = slot * (Math.PI / 4) + (row % 2 ? Math.PI / 8 : 0);
        var R3 = 9.6;
        cards3.push({
          idx: i, t: t, mesh: mesh, mat: mat, shMat: shMat,
          localPos: new THREE.Vector3(R3 * Math.cos(lat) * Math.sin(lon), R3 * Math.sin(lat), R3 * Math.cos(lat) * Math.cos(lon)),
          lon: lon, bobPhase: seeded3(i * 43 + 8) * 6.283, bobSpeed: .32 + seeded3(i * 41 + 6) * .35,
          targetPos: new THREE.Vector3(), scale: 1, hover: 0
        });
        mesh.position.copy(cards3[cards3.length - 1].localPos);
      });
      globeEuler3 = new THREE.Euler(0, 0, 0, 'YXZ');
      globeQuat3 = new THREE.Quaternion();
      threeOK = true;
      resize3D();
      if (curTheme) pushTheme3D(curTheme);
      return true;
    } catch (e) { threeOK = false; return false; }
  }
  function resize3D() {
    if (!threeOK || !renderer3) return;
    var r = stageEl.getBoundingClientRect(), aspect = Math.max(.4, r.width / Math.max(1, r.height));
    renderer3.setSize(r.width, r.height, false);
    camera3.aspect = aspect; camera3.updateProjectionMatrix();
    spread3 = Math.min(1, Math.max(.55, aspect * 1.18));
    baseDist3 = aspect >= 1.45 ? 23 : (aspect >= 1.1 ? 30 : (aspect >= .75 ? 34 : 40));
    if (!resize3Done) { dist3 = baseDist3; targetDist3 = baseDist3; resize3Done = true; }
    targetDist3 = clamp(targetDist3, baseDist3 * .78, baseDist3 * 1.4);
    dist3 = clamp(dist3, baseDist3 * .78, baseDist3 * 1.4);
  }
  function pushTheme3D(theme) {
    if (!threeOK) return;
    var THREE = window.THREE;
    skyU3.uSkyTop.value.set(theme.bg1);
    skyU3.uSkyBot.value.set(theme.bg3);
    skyU3.uCloud.value.set(theme.blobC);
    skyU3.uSun.value.set(theme.accent2);
    skyU3.uSunI.value = .05 + theme.glowI * .10;
    blobU3.uBlue.value.set(theme.blobA);
    blobU3.uPink.value.set(theme.blobB);
    blobU3.uYellow.value.set(theme.blobC);
    blobU3.uDeep.value.set(theme.accent2);
    blobU3.uRim.value.set(theme.accent);
    halo3.material.color.set(theme.accent2);
    dust3.forEach(function (p) { p.material.color.set(theme.particle); });
    cards3.forEach(function (c) { c.shMat.color.set(theme.accent2); });
    blobBase3 = { a: I.parseColor(theme.blobA).o, b: I.parseColor(theme.blobB).o, c: I.parseColor(theme.blobC).o };
  }
  function focusCard3D(idx) {
    if (!threeOK) return;
    var card = cards3[idx]; if (!card) return;
    var twoPi = Math.PI * 2, want = -card.lon;
    while (want - targetYaw3 > Math.PI) want -= twoPi;
    while (want - targetYaw3 < -Math.PI) want += twoPi;
    targetYaw3 = want; velYaw3 = 0; focus3 = true;
    /* bring the card to front-BOTTOM (mockup composition): blob stays visible centre */
    var cardLat = Math.asin(clamp(card.localPos.y / 9.6, -1, 1));
    targetPitch3 = clamp(-cardLat - 0.52, -1.13, 1.13);
  }
  var scratch3 = null, scratch3b = null;
  function update3D(dt, now) {
    var THREE = window.THREE;
    if (!scratch3) { scratch3 = new THREE.Vector3(); scratch3b = new THREE.Vector3(); }
    var theme = curTheme; if (!theme) return;
    elapsed3 += reduced ? 0 : dt;
    /* idle auto-spin + inertia */
    if (!reduced && !stillMode && now - lastInput3 > 3200 && state.view === 'stage') targetYaw3 += dt * .05;
    targetYaw3 += velYaw3 * dt; velYaw3 *= Math.exp(-2.4 * dt); if (Math.abs(velYaw3) < .003) velYaw3 = 0;
    yaw3 += (targetYaw3 - yaw3) * (1 - Math.exp(-9 * dt));
    pitch3 += (targetPitch3 - pitch3) * (1 - Math.exp(-7 * dt));
    dist3 += (targetDist3 - dist3) * (1 - Math.exp(-6.5 * dt));
    globeQuat3.setFromEuler(globeEuler3.set(pitch3, yaw3, 0));
    /* blob */
    blobGroup3.position.set(0, compY3, 0);
    blobU3.uTime.value = elapsed3;
    blobU3.uAmp.value = reduced ? .6 : theme.blobAmp;
    blobU3.uFlowSpeed.value = reduced ? .4 : theme.blobSpeed;
    skyU3.uTime.value = elapsed3;
    var pulse3 = 1;
    if (theme.effect === 'tight') pulse3 = .93 + .07 * Math.sin(elapsed3 * .55);
    if (theme.effect === 'burst') pulse3 = 1 + .05 * Math.sin(elapsed3 * .4);
    if (theme.effect === 'heartbeat' || theme.signature === 'heartbeat') pulse3 *= 1 + .03 * Math.pow(Math.max(Math.sin(elapsed3 * 1.7), 0), 3);
    if (theme.vibe === 'wild') pulse3 = 1 + .05 * Math.sin(elapsed3 * 2.4) + .035 * Math.sin(elapsed3 * 5.1 + 1.3); /* breathing, galloping */
    blobU3.uFold.value += ((theme.effect === 'fold' ? 1 : 0) - blobU3.uFold.value) * Math.min(1, dt * 2);
    blobMesh3.scale.setScalar(.82 * (theme.blobScale || 1) * pulse3);
    blobMesh3.quaternion.copy(globeQuat3);
    var hs = 11 * (theme.effect === 'burst' ? 1.25 + .18 * Math.sin(elapsed3 * .4) : 1);
    halo3.scale.set(hs, hs, 1);
    halo3.material.opacity = .45 + (theme.effect === 'burst' ? .15 * Math.sin(elapsed3 * .4) : 0);
    if ((theme.effect === 'hue-cycle' || theme.effect === 'fold') && blobBase3) {
      var off = theme.effect === 'fold' ? 70 * Math.sin(elapsed3 * .16) - 10 : Math.sin(elapsed3 * .22) * 48;
      function setFromOklch(uniform, base, deg) {
        var c = I.oklchToRgb255({ l: base.l, c: base.c, h: (base.h + deg + 360) % 360 });
        uniform.value.setRGB(c[0] / 255, c[1] / 255, c[2] / 255);
      }
      setFromOklch(blobU3.uBlue, blobBase3.a, off);
      setFromOklch(blobU3.uPink, blobBase3.b, off * .7);
      setFromOklch(blobU3.uYellow, blobBase3.c, off * .4);
    }
    dust3.forEach(function (p) { p.rotation.y += dt * .012 * theme.drift; });
    /* cards */
    var posterScale = (stageW <= 720 ? .82 : 1.12) * (baseDist3 / 27);
    var kPos = 1 - Math.exp(-5.5 * dt);
    for (var i = 0; i < cards3.length; i++) {
      var c = cards3[i];
      scratch3.copy(c.localPos).multiplyScalar(spread3).applyQuaternion(globeQuat3);
      scratch3b.copy(scratch3);
      var len = Math.max(.001, scratch3b.length());
      var bob = Math.sin(elapsed3 * c.bobSpeed + c.bobPhase) * .045;
      c.targetPos.set(scratch3.x, compY3 + scratch3.y * .55 + bob, scratch3.z);
      c.mesh.position.lerp(c.targetPos, kPos);
      var haze = (1 - scratch3b.z / len) / 2;
      var isSel = c.idx === state.sel;
      c.mat.opacity = isSel ? 1 : 1 - haze * .34;
      c.mesh.rotation.y = Math.atan2(scratch3b.x, scratch3b.z) * .30;
      var ts = posterScale * (isSel ? 1.07 : 1);
      c.scale += (ts - c.scale) * (1 - Math.exp(-6 * dt));
      c.mesh.scale.setScalar(Math.max(.001, c.scale));
    }
    /* camera rests on the globe (mockup composition: blob visible centre, posters ring it) */
    if (!lookCur3) lookCur3 = new THREE.Vector3(0, compY3, 0);
    var camD3 = dist3;
    var wantLookX = state.view === 'stage' ? 2.3 : 0;
    lookX3 += (wantLookX - lookX3) * (1 - Math.exp(-5 * dt));
    scratch3.set(lookX3, compY3 - .55, 0);
    lookCur3.lerp(scratch3, 1 - Math.exp(-6 * dt));
    scratch3b.set(lookCur3.x, lookCur3.y + camD3 * .184, lookCur3.z + camD3 * .983);
    camera3.position.lerp(scratch3b, 1 - Math.exp(-7 * dt));
    camera3.lookAt(lookCur3);
    renderer3.render(scene3, camera3);
  }
  function bindStage3D() {
    var dragging = false, moved = 0, lastX = 0, lastY = 0, downT = 0;
    var raycaster = new THREE.Raycaster(), pickVec = new THREE.Vector2();
    stageEl.addEventListener('pointerdown', function (ev) {
      if (state.view !== 'stage' || ev.target.closest('.detail,.prompt-pill,.stage-top')) return;
      dragging = true; moved = 0; lastX = ev.clientX; lastY = ev.clientY; downT = performance.now();
      focus3 = false;
      lastInput3 = performance.now(); velYaw3 = 0; lastInteract = performance.now();
      stageEl.classList.add('dragging');
      try { stageEl.setPointerCapture(ev.pointerId); } catch (e) {}
    });
    stageEl.addEventListener('pointermove', function (ev) {
      if (!dragging) return;
      var dx = ev.clientX - lastX, dy = ev.clientY - lastY;
      lastX = ev.clientX; lastY = ev.clientY; moved += Math.abs(dx) + Math.abs(dy);
      targetYaw3 += dx * .0052; velYaw3 = dx * .0052 * 60;
      targetPitch3 = clamp(targetPitch3 + dy * .0035, -1.13, 1.13);
      lastInput3 = performance.now(); lastInteract = performance.now();
    });
    function endDrag(ev) {
      if (!dragging) return;
      dragging = false; stageEl.classList.remove('dragging');
      lastInput3 = performance.now(); lastInteract = performance.now();
      if (moved < 7 && performance.now() - downT < 500 && state.view === 'stage') {
        var r = stageEl.getBoundingClientRect();
        pickVec.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
        pickVec.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
        raycaster.setFromCamera(pickVec, camera3);
        var meshes = cards3.map(function (c) { return c.mesh; });
        var hits = raycaster.intersectObjects(meshes, false);
        if (hits.length) {
          var idx = hits[0].object.userData.idx;
          if (idx !== state.sel) selectTitle(idx);
        }
      }
    }
    stageEl.addEventListener('pointerup', endDrag);
    stageEl.addEventListener('pointercancel', endDrag);
    stageEl.addEventListener('wheel', function (ev) {
      if (state.view !== 'stage') return;
      ev.preventDefault();
      targetDist3 = clamp(targetDist3 + ev.deltaY * .02, baseDist3 * .78, baseDist3 * 1.4);
      lastInput3 = performance.now(); lastInteract = performance.now();
    }, { passive: false });
  }

  /* ---------- interaction ---------- */
  function bindStage() {
    if (threeOK) { bindStage3D(); bindStageChrome(); return; }
    bindStage2D();
    bindStageChrome();
  }
  function bindStageChrome() {
    $('promptForm').addEventListener('submit', function (ev) { ev.preventDefault(); });
    document.querySelectorAll('.action-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        var on = b.getAttribute('aria-pressed') === 'true';
        document.querySelectorAll('.action-btn').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
        b.setAttribute('aria-pressed', String(!on));
      });
    });
  }
  function bindStage2D() {
    var dragging = false, moved = 0, lastX = 0, lastY = 0, downT = 0, downSlot = -1;
    stageEl.addEventListener('pointerdown', function (ev) {
      if (state.view === 'wall' || ev.target.closest('.detail,.prompt-pill,.stage-top,.wall-card')) return;
      dragging = true; moved = 0; lastX = ev.clientX; lastY = ev.clientY; downT = performance.now();
      lastInteract = performance.now(); velY = 0;
      stageEl.classList.add('dragging'); stageEl.setPointerCapture(ev.pointerId);
      var btn = ev.target.closest('.poster3d');
      downSlot = btn ? Number(btn.dataset.slot) : -1;
    });
    stageEl.addEventListener('pointermove', function (ev) {
      if (!dragging) return;
      var dx = ev.clientX - lastX, dy = ev.clientY - lastY;
      lastX = ev.clientX; lastY = ev.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      var d = dx * 0.0052;
      rotY += d; targetRotY = rotY; velY = d * 8;
      zoom = clamp(zoom + dy * -0.0006, 0.78, 1.3);
      lastInteract = performance.now();
    });
    function endDrag(ev) {
      if (!dragging) return;
      dragging = false; stageEl.classList.remove('dragging');
      if (moved < 7 && downSlot >= 0 && performance.now() - downT < 500) {
        var idx = slotTitleIdx[downSlot];
        if (idx != null && idx !== state.sel) selectTitle(idx);
        else if (idx === state.sel) { /* already front: gentle pulse of zoom */ zoom = clamp(zoom + 0.04, 0.78, 1.3); }
      } else if (moved >= 7) { targetRotY = rotY; }
      lastInteract = performance.now();
    }
    stageEl.addEventListener('pointerup', endDrag);
    stageEl.addEventListener('pointercancel', endDrag);
    stageEl.addEventListener('wheel', function (ev) {
      if (state.view === 'wall') return;
      ev.preventDefault();
      zoom = clamp(zoom - ev.deltaY * 0.0007, 0.78, 1.3);
      lastInteract = performance.now();
    }, { passive: false });
  }

  /* ---------- wire up ---------- */
  function init() {
    var startIdx = slugIndex(params.get('t'));
    if (startIdx < 0 && params.get('vibe')) { var rv = repTitleForVibe(params.get('vibe')); if (rv >= 0) startIdx = rv; }
    if (startIdx < 0) startIdx = 0;
    state.sel = startIdx;
    TITLES.forEach(function (t) { if (!t.poster) t.poster = placeholderPoster(t); });
    $('posterTouch').value = Math.round(state.touch * 100);
    $('posterTouchOut').textContent = Math.round(state.touch * 100) + '%';
    document.querySelectorAll('#strengthSeg button').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.strength === state.strength));
      b.addEventListener('click', function () {
        state.strength = b.dataset.strength;
        document.querySelectorAll('#strengthSeg button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        state.themeCache = {};
        var t = TITLES[state.sel], theme = currentTargetTheme();
        fillDetail(t, theme);
        transitionTo(theme, 600);
        if (state.view === 'wall') buildWall();
      });
    });
    $('btnWall').addEventListener('click', function () { showView('wall'); });
    $('btnStage').addEventListener('click', function () { showView('stage'); });
    $('btnVibes').addEventListener('click', function () { showView('vibes'); });
    $('logoBtn').addEventListener('click', function () { showView('stage'); selectTitle(0); });

    buildPlayground();
    buildVibeChips();
    buildTitleGrid();
    buildGlobe();
    resize();
    window.addEventListener('resize', resize);
    if (init3D()) { stageEl.classList.add('has3d'); focusCard3D(state.sel); yaw3 = targetYaw3; }
    else stageEl.classList.add('no3d');

    var t0 = TITLES[state.sel];
    var daylight = E.themeFor({ genreIds: [18], mood: M(.88, .5, .1, .4, .3), strength: state.strength });
    applyTheme(daylight);
    fillDetail(t0, themeForTitle(t0));
    syncSliders(t0.moodVec);
    state.playGenres = t0.genreIds.slice(0, 3).filter(function (id) { return PLAY_GENRES.indexOf(id) > -1; });
    if (!state.playGenres.length) state.playGenres = [18];
    document.querySelectorAll('#genreChips .gchip').forEach(function (c) { c.setAttribute('aria-pressed', String(state.playGenres.indexOf(Number(c.dataset.gid)) > -1)); });
    state.playVibes = t0.vibes.map(function (x) { return { id: x.id, strength: x.strength }; });
    syncVibeChips();
    assignWindow(t0.index); focusSlot(OFFSETS.indexOf(0));
    /* normalise rotation so the selected poster starts front */
    rotY = 0; targetRotY = 0;
    bindStage();
    var still = params.get('still') === '1';
    if (still || reduced) applyTheme(themeForTitle(t0));
    else transitionTo(themeForTitle(t0), 1100);
    if (params.get('view') === 'wall') showView('wall');
    else if (params.get('view') === 'vibes') showView('vibes');
    else if (!params.get('t') && !params.get('vibe')) showView('vibes');
    extractPosterColors(t0);
    requestAnimationFrame(function (n) { lastT = n; tick(n); });
    setTimeout(runMetrics, 350);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
