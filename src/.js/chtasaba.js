const params = new URLSearchParams(location.search);

const insta =
  !sessionStorage.getItem("insta_seen") &&
  ((params.get("utm_source") === "ig" &&
    params.get("utm_medium") === "social" &&
    params.get("utm_content") === "link_in_bio") ||
    /Instagram/i.test(navigator.userAgent));

if (insta) {
  sessionStorage.setItem("insta_seen", "1");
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
        <p class="enter" style="--i: 2"><span class="highlight">Chatbootycheeks:</span> <a href="/fih"><img src="/.img/fih.webp" alt="fih pic" height="120" style="vertical-align: top;"/></a></p>
        </main>
    `;
}
