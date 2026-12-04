// saját hibaosztály a felhasználónak szóló hibákhoz
class AppError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

const badRequest = (msg) => new AppError(400, msg);
const unauthorized = (msg = 'Ehhez be kell jelentkezned.') => new AppError(401, msg);
const forbidden = (msg = 'Ehhez nincs jogosultságod.') => new AppError(403, msg);
const notFound = (msg = 'Nem található.') => new AppError(404, msg);
const conflict = (msg) => new AppError(409, msg);
const tooManyRequests = (msg) => new AppError(429, msg);

module.exports = { AppError, badRequest, unauthorized, forbidden, notFound, conflict, tooManyRequests };
