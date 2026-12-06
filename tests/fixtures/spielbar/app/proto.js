var zeige = function (id) { document.querySelectorAll('.screen').forEach(function (s) { s.classList.toggle('active', s.id === id) }) }
document.getElementById('go-details').onclick = function () { zeige('s-details') }
document.getElementById('back1').onclick = function () { zeige('s-start') }
document.getElementById('go-anfrage').onclick = function () { zeige('s-done') }
document.getElementById('go-start').onclick = function () { zeige('s-start') }
