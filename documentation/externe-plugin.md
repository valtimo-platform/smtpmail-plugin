# SMTP-mail als externe plugin

Verstuurt e-mail via je eigen SMTP-server. Deze externe plugin staat naast de bestaande plugin; aan de bestaande plugin
verandert niets.

## Instellen

SMTP-mail draait als app. Verbind de app onder **Externe plugins** en maak een pluginconfiguratie aan.

| Instelling | Wat het doet |
|---|---|
| **Host** | De naam van je SMTP-server. |
| **Poort** | Meestal 587 of 465. |
| **Protocol** | smtp of smtps. |
| **Authenticatie** | Zet aan als je server om een gebruikersnaam en wachtwoord vraagt. |
| **Gebruikersnaam en Wachtwoord** | Het account waarmee je inlogt op de server. |
| **STARTTLS inschakelen** | Versleutelt de verbinding. |
| **Standaard e-mailadres afzender** | De afzender als een e-mail er geen noemt. |
| **Standaardnaam afzender** | De naam die ontvangers bij die afzender zien. |

## Gebruiken met de plugin Mail

Koppel in de pluginconfiguratie van **Mail** het contract **Mail** aan je SMTP-mail-configuratie.
Processen en bouwblokken koppel je daarna aan Mail. Vul een standaardafzender in als je bouwblokken geen afzender opgeven.

## Wat kan wel en niet

Wel:

- Meerdere ontvangers, CC en BCC.
- Een antwoordadres en een eigen afzender.
- Kleine bijlagen.

Niet:

- Sjablonen: gebruik in Mail de actie **Mail versturen**.
