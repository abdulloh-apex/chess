# Crown Chess

Crown Chess is a chess website that runs in your browser. Play people online, play the computer, play a friend with a link, and solve puzzles.

## Play

Play online at **https://abdulloh-apex.github.io/chess/**

## Features

- **Play Online:** get matched with another player. Time controls: 1 min, 3 | 2, 5 min and 10 min. Clocks, draw offers, resign, abort, and a "claim win" button if the other player leaves.
- **Ratings:** everyone starts at 800. Online games change your rating, just like on big chess sites.
- **Friends:** search for a player by name, send a friend request, and challenge your friends to a game. They get a pop-up and can say Play or No thanks. You can see who is online.
- **Chat:** chat with the other player during online games (with quick messages like "Good luck!"), and private chat with friends. Rude words, links, phone numbers, emails and social media names are blocked. You can mute the other player, or turn chat off in Settings.
- **Coins & Shop:** earn coins by winning (online win 10, draw 4; friend win 6, draw 3; bots 2–30; puzzles 1). Losing gives 0, never negative. Spend them on avatars, name colors, titles, boards, piece styles, win effects and chat packs.
- **Admin tools (only Abdulloh):** change any piece into another piece, switch its color, delete it, add new pieces, delete all the other side's pieces, turn your pawns into queens, +1 minute, win now (bots), and 💡 best move (with Auto). The server checks that only the admin can do this. In online games, admin tools make the game unrated and the other player is told.
- **Play with a link:** make a link, send it, and the game starts when your friend opens it. Friend games don't change your rating.
- **Checkmark:** only Abdulloh has the blue checkmark in Crown Chess (the `cc_badges` table).
- **Play Computer:** 7 bots, from Pip (250) to Crown Master (3000), with hints and undo. Beat a bot to earn its crown.
- **Puzzles:** hundreds of puzzles (checkmates and winning moves) with a puzzle rating and streaks.
- **Daily Puzzle:** a new puzzle every day, the same for everyone.
- **Leaderboard:** online rating, puzzle rating and most wins.
- **Your name:** the same player name as in Powder Rush and Crown Racers. Rude names are blocked.
- **Settings:** 6 board colors, sounds, legal move dots, coordinates, auto-queen.
- Works on phones and computers. No sign in.

## How it works

- Plain HTML, CSS and JavaScript. No build step. GitHub Pages serves the files.
- `vendor/chess.js` checks the chess rules.
- `vendor/stockfish/` is the Stockfish chess engine (lite, single-threaded WASM) for the bots and hints.
- `data/puzzles.json` holds the puzzles. Each one was found and checked with Stockfish.
- Online play uses the same Supabase project as Powder Rush and Crown Racers:
  - `supabase/chess.sql`, `supabase/friends.sql`, `supabase/chat.sql`, `supabase/admin.sql` and `supabase/shop.sql` make the tables and functions (already run on the project).
  - `supabase/functions/chess-move` is an Edge Function that checks every online move is legal before saving it.

## Made by

Made by Abdulloh.

## Credits

- [Stockfish](https://stockfishchess.org/) and [stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3.0, see `vendor/stockfish/Copying.txt`)
- [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause)
- Chess pieces by Colin M.L. Burnett (BSD license)
