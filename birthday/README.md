# Jamima's birthday site

`site/` is the whole website. There is nothing to install.

1. **Look at it**: double-click `site/index.html`. On your laptop it shows gaps and a to-do list. Add `?live` to the address to see her version.
2. **Words**: edit `site/content.js`. Replace each `TODO`. Anything left as `TODO` is hidden from her.
3. **Photos**: open `photo-tool.html`, drop photos in, press Download photos. Unzip, and move `photos.js` and the `photos` folder into `site/`.
4. **Song (optional)**: put an mp3 in `site/` and write its name in `content.js`.
5. **Put it online**: sign in to Netlify, then drag the `site` folder onto https://app.netlify.com/drop. Rename the site there for a nicer link.
6. **Test the link** on a phone in a private tab before you send it.

**Keep it private:** this repository is public. Photos and songs are ignored by git, but `content.js` is not, so don't commit your finished messages. Don't merge this folder to `main` either, because `main` is published with the app.

Anyone who has the link can open the site. It asks search engines not to list it.
