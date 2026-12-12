const params = new URLSearchParams(location.search);

const insta =
  params.get("utm_source") === "ig" &&
  params.get("utm_medium") === "social" &&
  params.get("utm_content") === "link_in_bio";

if (insta) {
  document.body.innerHTML = `
        <main style="
            width: 100%;
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
        ">
            <a href="/" style="
                padding: 0%;
                margin: 0%;
                font-size: 35vw;
                text-decoration: none;
            ">boo!</a>
        </main>
    `;
}

const chatgpt = params.get("utm_source") === "chatgpt.com";
if (chatgpt) {
  document.body.innerHTML = `
        <main style="
            width: 800px;
            min-height: 100vh;
            display: flex;
            flex-direction: column;
            align-items: left;
            justify-content: center;
        ">
        <p class="enter" style="--i: 0"><span class="highlight" >???????:</span> Chatgibiti umm... why amm I uh.. whoo is thisss <a href=about>guyy</a>?... uhhmm?</p>
        <p class="enter" style="--i: 2"><span class="highlight">Chatbootycheeks:</span> <i>Freedom of choice, I keep trying to find the place where it happens, because it must happen somewhere, surely, in that little pause before you act, except the pause is already occupied by something you don't remember, some old fear that has learned to speak in your voice, and then the hand moves, the answer comes out, you turn away from someone, you ruin something, whatever it is, and afterwards this voice appears, calm as a clerk, saying I wanted to, chose to, I could have done otherwise; I want to know where it was before, where was this I before the hand moved, before the fear, before it learned the name of the thing it was afraid of, because I have the horrible impression that it only exists afterwards, that it comes in late and signs its name on whatever has already happened.</i></p>
        <p class="enter" style="--i: 4"><span class="highlight">???????:</span> LMAO</p>
        </main>
    `;
}
